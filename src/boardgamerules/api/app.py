"""FastAPI application factory, middleware wiring, and production composition root."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Sequence
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from pydantic import ValidationError
from qdrant_client import AsyncQdrantClient

from boardgamerules.ai.config import AiSettings
from boardgamerules.ai.generator import create_gemini_ai_generator
from boardgamerules.api.auth import (
    AuthService,
    GoogleOAuthTokenVerifier,
    SessionTokenManager,
    resolve_session_secret_key,
)
from boardgamerules.api.config import (
    ApiSettings,
    AuthMode,
    assert_safe_runtime_auth_mode,
)
from boardgamerules.api.dependencies import AppDependencies
from boardgamerules.api.errors import register_exception_handlers
from boardgamerules.api.routes import (
    admin_router,
    auth_router,
    games_router,
    history_router,
)
from boardgamerules.api.routes.admin import UPLOAD_MANUAL_PATH
from boardgamerules.api.schemas import HealthResponse
from boardgamerules.api.upload import ManualUploadService, UploadSizeLimitMiddleware
from boardgamerules.batch.storage import LocalPdfStorage
from boardgamerules.db.mongo import open_nosql_repository
from boardgamerules.domain.ai import GeneratedRuleAnswer, GeneratedRulebook, QuickRecap
from boardgamerules.domain.contracts import (
    AiRuleGenerator,
    NoSqlRepository,
    RulebookFetcher,
    UserRepository,
)
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    DomainValidationError,
    ExternalRuleFetchError,
)
from boardgamerules.domain.manual import FetchedRulebook
from boardgamerules.domain.rag import RuleChunk
from boardgamerules.fetcher.config import FetcherSettings
from boardgamerules.fetcher.pdf_downloader import PdfDownloadConfig, PdfDownloader
from boardgamerules.fetcher.rulebook_fetcher import (
    InternetRulebookFetcher,
    RulebookFetcherConfig,
)
from boardgamerules.fetcher.search_provider import GeminiRulebookUrlFinder
from boardgamerules.logging_config import configure_logging
from boardgamerules.orchestrator.models import OrchestratorDependencies
from boardgamerules.orchestrator.service import RuleOrchestrator
from boardgamerules.rag.config import (
    RagSettings,
    create_embedding_provider_from_settings,
    create_qdrant_client_from_settings,
)
from boardgamerules.rag.pdf_extractor import PyMuPdfTextExtractor
from boardgamerules.rag.qdrant_engine import QdrantRagEngine

_DEV_DEFAULT_COLLECTION = "rulebook_chunks"
_DEV_DEFAULT_VECTOR_SIZE = 768
_DEV_DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"
logger = logging.getLogger(__name__)


# CONCEPT: [System Design] Composition Root & FastAPI Lifespan Dependency Injection
# A "Composition Root" is the single startup place where the app opens its real external
# connections (MongoDB, Qdrant, Gemini, HTTP client, PDF storage) and wires services together.
# FastAPI's lifespan hook uses AsyncExitStack to close every opened connection automatically on
# shutdown, while tests can pass an explicit AppDependencies bundle with fast offline fakes.
def create_app(
    dependencies: AppDependencies | None = None,
    settings: ApiSettings | None = None,
) -> FastAPI:
    resolved_settings = _resolve_api_settings(dependencies, settings)
    app = FastAPI(
        title="BoardGameRules API",
        version="0.1.0",
        lifespan=_build_app_lifespan(dependencies, resolved_settings),
    )
    _configure_middlewares(app, resolved_settings)
    register_exception_handlers(app)
    _register_routers(app)
    return app


def _resolve_api_settings(
    dependencies: AppDependencies | None,
    settings: ApiSettings | None,
) -> ApiSettings:
    if dependencies is not None:
        return dependencies.settings
    return settings or ApiSettings.from_env()


def _build_app_lifespan(
    dependencies: AppDependencies | None,
    settings: ApiSettings,
):
    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI) -> AsyncIterator[None]:
        if dependencies is not None:
            fastapi_app.state.dependencies = dependencies
            yield
            return

        configure_logging()
        async with _build_runtime_dependencies(settings) as runtime_dependencies:
            fastapi_app.state.dependencies = runtime_dependencies
            yield

    return lifespan


def _configure_middlewares(app: FastAPI, settings: ApiSettings) -> None:
    app.add_middleware(
        UploadSizeLimitMiddleware,
        upload_path=UPLOAD_MANUAL_PATH,
        max_pdf_bytes=settings.max_upload_pdf_bytes,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )


def _register_routers(app: FastAPI) -> None:
    @app.get("/health", response_model=HealthResponse, tags=["system"])
    async def health_check() -> HealthResponse:
        return HealthResponse(status="ok")

    app.include_router(auth_router)
    app.include_router(games_router)
    app.include_router(history_router)
    app.include_router(admin_router)


@dataclass(frozen=True)
class _RuntimeSettings:
    api: ApiSettings
    rag: RagSettings
    ai: AiSettings
    fetcher: FetcherSettings


@asynccontextmanager
async def _build_runtime_dependencies(
    api_settings: ApiSettings,
) -> AsyncIterator[AppDependencies]:
    runtime_settings = _load_runtime_settings(api_settings)

    async with AsyncExitStack() as stack:
        database = await stack.enter_async_context(
            open_nosql_repository(
                mongodb_uri=runtime_settings.rag.mongodb_uri,
                mongodb_database=runtime_settings.rag.mongodb_database,
            )
        )
        qdrant_client = create_qdrant_client_from_settings(runtime_settings.rag)
        stack.push_async_callback(qdrant_client.close)

        http_client = await stack.enter_async_context(
            httpx.AsyncClient(
                timeout=runtime_settings.fetcher.http_timeout_seconds,
                headers={"User-Agent": runtime_settings.fetcher.user_agent},
            )
        )
        yield _assemble_app_dependencies(
            runtime_settings=runtime_settings,
            database=database,
            qdrant_client=qdrant_client,
            http_client=http_client,
        )


def _load_runtime_settings(api_settings: ApiSettings) -> _RuntimeSettings:
    assert_safe_runtime_auth_mode(api_settings)
    if api_settings.auth_mode == AuthMode.DEV_LOCAL and not api_settings.admin_emails:
        logger.warning(
            "Running in dev_local mode with ADMIN_EMAILS unset; "
            "local dev sessions have administrator privileges",
            extra={"auth_mode": str(api_settings.auth_mode)},
        )

    rag_settings = _load_rag_settings(api_settings)
    if api_settings.auth_mode == AuthMode.GOOGLE and (
        not rag_settings.mongodb_uri or not rag_settings.mongodb_database
    ):
        raise DomainValidationError(
            "MONGODB_URI and MONGODB_DATABASE are required when AUTH_MODE=google."
        )
    return _RuntimeSettings(
        api=api_settings,
        rag=rag_settings,
        ai=AiSettings.from_env(),
        fetcher=FetcherSettings.from_env(),
    )


def _assemble_app_dependencies(
    *,
    runtime_settings: _RuntimeSettings,
    database: NoSqlRepository,
    qdrant_client: AsyncQdrantClient,
    http_client: httpx.AsyncClient,
) -> AppDependencies:
    rag_engine = QdrantRagEngine(
        client=qdrant_client,
        embedder=create_embedding_provider_from_settings(runtime_settings.rag),
        collection_name=runtime_settings.rag.qdrant_collection_name,
        vector_size=runtime_settings.rag.qdrant_vector_size,
    )
    ai_generator = _build_ai_generator(runtime_settings.api, runtime_settings.ai)
    rulebook_fetcher = _build_rulebook_fetcher(
        runtime_settings.api,
        runtime_settings.fetcher,
        http_client,
    )
    pdf_storage = LocalPdfStorage(base_dir=runtime_settings.api.rulebooks_dir)

    orchestrator = RuleOrchestrator(
        OrchestratorDependencies(
            manual_repo=database,
            history_repo=database,
            rag_engine=rag_engine,
            rulebook_fetcher=rulebook_fetcher,
            ai_generator=ai_generator,
        )
    )
    auth_service = _build_auth_service(runtime_settings.api, database)
    upload_service = ManualUploadService(
        pdf_storage=pdf_storage,
        pending_repo=database,
        max_upload_pdf_bytes=runtime_settings.api.max_upload_pdf_bytes,
    )
    return AppDependencies(
        settings=runtime_settings.api,
        auth_service=auth_service,
        orchestrator=orchestrator,
        manual_repo=database,
        pending_repo=database,
        rag_engine=rag_engine,
        upload_service=upload_service,
    )


def _load_rag_settings(api_settings: ApiSettings) -> RagSettings:
    try:
        return RagSettings.from_env()
    except ValidationError:
        if api_settings.auth_mode != AuthMode.DEV_LOCAL:
            raise
        logger.warning(
            "QDRANT_* settings not configured; using in-memory Qdrant for dev_local mode",
            extra={"auth_mode": str(api_settings.auth_mode)},
        )
        return RagSettings(
            qdrant_url=":memory:",
            qdrant_collection_name=_DEV_DEFAULT_COLLECTION,
            qdrant_vector_size=_DEV_DEFAULT_VECTOR_SIZE,
            gemini_embedding_model=_DEV_DEFAULT_EMBEDDING_MODEL,
        )


def _build_ai_generator(
    api_settings: ApiSettings,
    ai_settings: AiSettings,
) -> AiRuleGenerator:
    if ai_settings.gemini_api_key or ai_settings.use_vertexai:
        return create_gemini_ai_generator(ai_settings)
    if api_settings.auth_mode == AuthMode.GOOGLE:
        raise DomainValidationError(
            "Set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true when AUTH_MODE=google."
        )
    logger.warning(
        "GEMINI_API_KEY and GOOGLE_GENAI_USE_VERTEXAI are unset; "
        "AI generation and internet rulebook search will return 502 until configured",
        extra={"auth_mode": str(api_settings.auth_mode)},
    )
    return _UnconfiguredAiRuleGenerator()


def _build_rulebook_fetcher(
    api_settings: ApiSettings,
    fetcher_settings: FetcherSettings,
    http_client: httpx.AsyncClient,
) -> RulebookFetcher:
    if fetcher_settings.use_vertexai:
        genai_client = genai.Client(vertexai=True)
    elif fetcher_settings.gemini_api_key:
        genai_client = genai.Client(api_key=fetcher_settings.gemini_api_key)
    elif api_settings.auth_mode == AuthMode.GOOGLE:
        raise DomainValidationError(
            "Set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true when AUTH_MODE=google."
        )
    else:
        return _UnconfiguredRulebookFetcher()

    url_finder = GeminiRulebookUrlFinder(
        client=genai_client,
        model=fetcher_settings.gemini_search_model,
    )
    downloader = PdfDownloader(
        http_client=http_client,
        config=PdfDownloadConfig(
            timeout_seconds=fetcher_settings.http_timeout_seconds,
            max_pdf_bytes=fetcher_settings.max_pdf_bytes,
            max_redirects=fetcher_settings.max_redirects,
            user_agent=fetcher_settings.user_agent,
        ),
    )
    return InternetRulebookFetcher(
        url_finder=url_finder,
        downloader=downloader,
        pdf_extractor=PyMuPdfTextExtractor(),
        config=RulebookFetcherConfig(max_candidates=fetcher_settings.max_candidates),
    )


def _build_auth_service(api_settings: ApiSettings, user_repo: UserRepository) -> AuthService:
    secret_key = resolve_session_secret_key(api_settings)
    token_manager = SessionTokenManager(
        secret_key=secret_key,
        ttl_seconds=api_settings.session_ttl_seconds,
    )
    google_verifier = (
        GoogleOAuthTokenVerifier(api_settings.google_oauth_client_id)
        if api_settings.auth_mode == AuthMode.GOOGLE and api_settings.google_oauth_client_id
        else None
    )
    return AuthService(
        settings=api_settings,
        user_repo=user_repo,
        token_manager=token_manager,
        google_verifier=google_verifier,
    )


class _UnconfiguredAiRuleGenerator(AiRuleGenerator):
    async def generate_fallback_rules(self, game_title: str) -> GeneratedRulebook:
        raise AiGenerationError("AI generator is not configured.")

    async def generate_quick_recap(
        self,
        game_title: str,
        chunks: Sequence[RuleChunk],
    ) -> QuickRecap:
        raise AiGenerationError("AI generator is not configured.")

    async def answer_question(
        self,
        game_title: str,
        question: str,
        chunks: Sequence[RuleChunk],
    ) -> GeneratedRuleAnswer:
        raise AiGenerationError("AI generator is not configured.")


class _UnconfiguredRulebookFetcher(RulebookFetcher):
    async def fetch_rulebook(self, game_title: str) -> FetchedRulebook:
        raise ExternalRuleFetchError("Internet rulebook fetcher is not configured.")
