"""FastAPI integration tests covering authentication, games, RAG Q&A, history, and admin upload."""

from __future__ import annotations

from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pymupdf
import pytest
from qdrant_client import AsyncQdrantClient

from boardgamerules.api.app import create_app
from boardgamerules.api.auth import (
    AuthService,
    GoogleTokenVerifier,
    SessionTokenManager,
    VerifiedGoogleIdentity,
)
from boardgamerules.api.config import ApiSettings, AuthMode
from boardgamerules.api.dependencies import AppDependencies
from boardgamerules.api.upload import ManualUploadService
from boardgamerules.batch.storage import LocalPdfStorage
from boardgamerules.db.in_memory import InMemoryNoSqlRepository
from boardgamerules.domain.ai import GeneratedRuleAnswer, GeneratedRulebook, QuickRecap
from boardgamerules.domain.contracts import AiRuleGenerator, RulebookFetcher
from boardgamerules.domain.enums import ManualSource, ManualStatus, SavedEntryType
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    AuthenticationError,
    RulebookNotFoundError,
    StorageOperationError,
    UnknownGameError,
)
from boardgamerules.domain.manual import FetchedRulebook, GameManual
from boardgamerules.domain.rag import RuleChunk
from boardgamerules.orchestrator.models import OrchestratorDependencies
from boardgamerules.orchestrator.service import RuleOrchestrator
from boardgamerules.rag.embeddings import DeterministicEmbeddingProvider
from boardgamerules.rag.qdrant_engine import QdrantRagEngine

_TEST_SECRET = "k" * 40


def _create_sample_pdf_bytes(text: str = "SETUP\nPlace 19 terrain hexes.") -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), text)
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


class _FakeGoogleVerifier(GoogleTokenVerifier):
    def __init__(self, identities: dict[str, VerifiedGoogleIdentity]) -> None:
        self._identities = identities

    async def verify_id_token(self, id_token: str) -> VerifiedGoogleIdentity:
        identity = self._identities.get(id_token)
        if identity is None:
            raise AuthenticationError("Invalid Google ID token.")
        return identity


class _FakeRulebookFetcher(RulebookFetcher):
    def __init__(self, pdf_by_title: dict[str, bytes] | None = None) -> None:
        self._pdf_by_title = pdf_by_title or {}

    async def fetch_rulebook(self, game_title: str) -> FetchedRulebook:
        pdf_bytes = self._pdf_by_title.get(game_title.lower())
        if pdf_bytes is None:
            raise RulebookNotFoundError(game_title)
        return FetchedRulebook(
            game_title=game_title,
            source_url=f"https://publisher.example/{game_title.lower()}.pdf",
            pdf_bytes=pdf_bytes,
        )


class _FakeAiRuleGenerator(AiRuleGenerator):
    def __init__(self, *, fail_with: Exception | None = None) -> None:
        self._fail_with = fail_with

    async def generate_fallback_rules(self, game_title: str) -> GeneratedRulebook:
        if self._fail_with is not None:
            raise self._fail_with
        return GeneratedRulebook(
            game_title=game_title,
            overview=f"Overview of {game_title}.",
            setup_steps=("Deal starting cards.",),
            turn_structure=("Draw and play.",),
            winning_condition="Reach 10 victory points.",
        )

    async def generate_quick_recap(
        self,
        game_title: str,
        chunks: Sequence[RuleChunk],
    ) -> QuickRecap:
        if self._fail_with is not None:
            raise self._fail_with
        cited = tuple(chunk.chunk_id for chunk in chunks[:1]) if chunks else ()
        return QuickRecap(
            game_title=game_title,
            goal=f"Win {game_title}.",
            setup_highlights=("Place board in center.",),
            turn_summary=("Roll dice and collect resources.",),
            key_rules_to_remember=("Trading happens on your turn.",),
            is_grounded=bool(chunks),
            cited_chunk_ids=cited,
        )

    async def answer_question(
        self,
        game_title: str,
        question: str,
        chunks: Sequence[RuleChunk],
    ) -> GeneratedRuleAnswer:
        if self._fail_with is not None:
            raise self._fail_with
        if chunks:
            return GeneratedRuleAnswer(
                answer_text=f"Grounded answer for {game_title}: {chunks[0].text}",
                found_in_rules=True,
                cited_chunk_ids=(chunks[0].chunk_id,),
                is_grounded=True,
            )
        return GeneratedRuleAnswer(
            answer_text=f"Ungrounded answer for {game_title}.",
            found_in_rules=False,
            cited_chunk_ids=(),
            is_grounded=False,
        )


@asynccontextmanager
async def _open_test_api(
    tmp_path: Path,
    *,
    settings: ApiSettings | None = None,
    google_verifier: GoogleTokenVerifier | None = None,
    fetcher: RulebookFetcher | None = None,
    ai_generator: AiRuleGenerator | None = None,
    database: InMemoryNoSqlRepository | None = None,
) -> AsyncIterator[tuple[httpx.AsyncClient, InMemoryNoSqlRepository, QdrantRagEngine]]:
    api_settings = settings or ApiSettings(
        auth_mode=AuthMode.DEV_LOCAL,
        auth_secret_key=_TEST_SECRET,
        rulebooks_dir=tmp_path,
        max_upload_pdf_bytes=1024 * 1024,
    )
    repo = database or InMemoryNoSqlRepository()
    qdrant_client = AsyncQdrantClient(location=":memory:")
    rag_engine = QdrantRagEngine(
        client=qdrant_client,
        embedder=DeterministicEmbeddingProvider(vector_size=16),
        collection_name="test_chunks",
        vector_size=16,
    )
    pdf_storage = LocalPdfStorage(base_dir=tmp_path)
    orchestrator = RuleOrchestrator(
        OrchestratorDependencies(
            manual_repo=repo,
            history_repo=repo,
            rag_engine=rag_engine,
            rulebook_fetcher=fetcher or _FakeRulebookFetcher(),
            ai_generator=ai_generator or _FakeAiRuleGenerator(),
        )
    )
    auth_service = AuthService(
        settings=api_settings,
        user_repo=repo,
        token_manager=SessionTokenManager(
            secret_key=_TEST_SECRET,
            ttl_seconds=api_settings.session_ttl_seconds,
        ),
        google_verifier=google_verifier,
    )
    upload_service = ManualUploadService(
        pdf_storage=pdf_storage,
        pending_repo=repo,
        max_upload_pdf_bytes=api_settings.max_upload_pdf_bytes,
    )
    dependencies = AppDependencies(
        settings=api_settings,
        auth_service=auth_service,
        orchestrator=orchestrator,
        manual_repo=repo,
        pending_repo=repo,
        rag_engine=rag_engine,
        upload_service=upload_service,
    )
    app = create_app(dependencies=dependencies)
    try:
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as client,
        ):
            yield client, repo, rag_engine
    finally:
        await qdrant_client.close()


async def _dev_login_headers(
    client: httpx.AsyncClient,
    *,
    email: str = "dev@localhost.local",
    display_name: str = "Local Dev",
) -> dict[str, str]:
    response = await client.post(
        "/api/v1/auth/dev-login",
        json={"email": email, "display_name": display_name},
    )
    assert response.status_code == 200
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.anyio
async def test_should_return_ok_from_health_and_expose_auth_config(tmp_path: Path) -> None:
    # Arrange / Act
    async with _open_test_api(tmp_path) as (client, _, _):
        health = await client.get("/health")
        config = await client.get("/api/v1/auth/config")

    # Assert
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}
    assert config.status_code == 200
    assert config.json() == {"auth_mode": "dev_local", "google_client_id": None}


@pytest.mark.anyio
async def test_should_login_in_dev_local_mode_persist_user_profile_and_serve_auth_me(
    tmp_path: Path,
) -> None:
    # Arrange / Act
    async with _open_test_api(tmp_path) as (client, repo, _):
        login_response = await client.post("/api/v1/auth/dev-login", json={})
        payload = login_response.json()
        me_response = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {payload['access_token']}"},
        )
        persisted = await repo.get_user_by_id(payload["user"]["user_id"])

    # Assert
    assert login_response.status_code == 200
    assert payload["token_type"] == "bearer"
    assert payload["user"]["email"] == "dev@localhost.local"
    assert payload["user"]["is_admin"] is True
    assert me_response.status_code == 200
    assert me_response.json()["user_id"] == payload["user"]["user_id"]
    assert persisted is not None
    assert persisted.email == "dev@localhost.local"


@pytest.mark.anyio
async def test_should_reject_missing_or_invalid_bearer_token_with_401_and_www_authenticate(
    tmp_path: Path,
) -> None:
    # Arrange / Act
    async with _open_test_api(tmp_path) as (client, _, _):
        missing = await client.get("/api/v1/auth/me")
        invalid = await client.get(
            "/api/v1/games",
            headers={"Authorization": "Bearer forged.jwt.token"},
        )

    # Assert
    assert missing.status_code == 401
    assert missing.headers["www-authenticate"] == "Bearer"
    assert invalid.status_code == 401
    assert invalid.headers["www-authenticate"] == "Bearer"


@pytest.mark.anyio
async def test_should_login_with_google_oauth_persist_user_and_block_dev_login_in_google_mode(
    tmp_path: Path,
) -> None:
    # Arrange
    google_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="prod-client.apps.googleusercontent.com",
        auth_secret_key=_TEST_SECRET,
        admin_emails=("admin@example.com",),
        allowed_emails=("player@example.com",),
        rulebooks_dir=tmp_path,
    )
    verifier = _FakeGoogleVerifier(
        {
            "valid-google-token": VerifiedGoogleIdentity(
                google_sub="google-sub-999",
                email="player@example.com",
                display_name="Board Gamer",
            )
        }
    )

    # Act
    async with _open_test_api(
        tmp_path,
        settings=google_settings,
        google_verifier=verifier,
    ) as (client, repo, _):
        config = await client.get("/api/v1/auth/config")
        dev_blocked = await client.post("/api/v1/auth/dev-login", json={})
        bad_google = await client.post("/api/v1/auth/google", json={"id_token": "wrong"})
        ok_google = await client.post(
            "/api/v1/auth/google",
            json={"id_token": "valid-google-token"},
        )
        saved_user = await repo.get_user_by_google_sub("google-sub-999")

    # Assert
    assert config.json() == {
        "auth_mode": "google",
        "google_client_id": "prod-client.apps.googleusercontent.com",
    }
    assert dev_blocked.status_code == 403
    assert bad_google.status_code == 401
    assert ok_google.status_code == 200
    assert ok_google.json()["user"]["email"] == "player@example.com"
    assert ok_google.json()["user"]["is_admin"] is False
    assert saved_user is not None
    assert saved_user.display_name == "Board Gamer"


@pytest.mark.anyio
async def test_should_search_paginate_fetch_cached_game_and_list_ordered_rulebook_sections(
    tmp_path: Path,
) -> None:
    # Arrange
    async with _open_test_api(tmp_path) as (client, repo, rag_engine):
        headers = await _dev_login_headers(client)
        await repo.save_manual(
            GameManual(
                manual_id="manual-catan-1",
                game_id="catan",
                game_title="Catan",
                source=ManualSource.MANUAL_PDF,
                status=ManualStatus.READY,
            )
        )
        await repo.save_manual(
            GameManual(
                manual_id="manual-azul-1",
                game_id="azul",
                game_title="Azul",
                source=ManualSource.AI_GENERATED,
                status=ManualStatus.READY,
                summary_markdown="# Azul\n\nDraft colorful tiles.",
            )
        )
        await rag_engine.index_chunks(
            (
                RuleChunk(
                    chunk_id="catan-p2-c0002",
                    game_id="catan",
                    page_number=2,
                    section_title="Trading",
                    text="Players may trade resource cards on their turn.",
                ),
                RuleChunk(
                    chunk_id="catan-p1-c0001",
                    game_id="catan",
                    page_number=1,
                    section_title="Setup",
                    text="Place 19 terrain hexes in the frame.",
                ),
            )
        )

        # Act
        all_games = await client.get("/api/v1/games?limit=1&offset=0", headers=headers)
        filtered = await client.get("/api/v1/games?query=cat", headers=headers)
        cached_manual = await client.get("/api/v1/games/catan", headers=headers)
        sections = await client.get("/api/v1/games/catan/sections", headers=headers)
        missing = await client.get("/api/v1/games/unknown-game", headers=headers)

    # Assert
    assert all_games.status_code == 200
    assert all_games.json()["total"] == 2
    assert len(all_games.json()["games"]) == 1

    assert filtered.status_code == 200
    assert [game["game_id"] for game in filtered.json()["games"]] == ["catan"]

    assert cached_manual.status_code == 200
    assert cached_manual.json()["is_verified"] is True

    assert sections.status_code == 200
    section_items = sections.json()["sections"]
    assert [item["chunk_id"] for item in section_items] == ["catan-p1-c0001", "catan-p2-c0002"]
    assert section_items[0]["section_title"] == "Setup"

    assert missing.status_code == 404


@pytest.mark.anyio
async def test_should_resolve_game_rules_generate_quick_recap_and_answer_rag_question(
    tmp_path: Path,
) -> None:
    # Arrange
    pdf_bytes = _create_sample_pdf_bytes(
        "SETUP\n\nPlace 19 terrain hexes and deal 2 settlements per player."
    )
    fetcher = _FakeRulebookFetcher({"wingspan": pdf_bytes})

    # Act
    async with _open_test_api(tmp_path, fetcher=fetcher) as (client, _, _):
        headers = await _dev_login_headers(client)
        resolved = await client.post(
            "/api/v1/games/resolve",
            headers=headers,
            json={"game_title": "Wingspan"},
        )
        recap = await client.post(
            "/api/v1/games/recap",
            headers=headers,
            json={"game_title": "Wingspan", "top_k": 4},
        )
        qa = await client.post(
            "/api/v1/games/ask",
            headers=headers,
            json={"game_title": "Wingspan", "question": "How many settlements?", "top_k": 3},
        )

    # Assert
    assert resolved.status_code == 200
    assert resolved.json()["from_cache"] is False
    assert resolved.json()["manual"]["source"] == "internet_api"
    assert resolved.json()["manual"]["is_verified"] is True

    assert recap.status_code == 200
    assert recap.json()["is_grounded"] is True
    assert "## Goal" in recap.json()["markdown"]

    assert qa.status_code == 200
    assert qa.json()["found_in_rules"] is True
    assert qa.json()["is_verified"] is True
    assert len(qa.json()["citations"]) == 1


@pytest.mark.anyio
async def test_should_save_and_list_user_history_with_strict_cross_user_isolation(
    tmp_path: Path,
) -> None:
    # Arrange / Act
    async with _open_test_api(tmp_path) as (client, _, _):
        alice_headers = await _dev_login_headers(
            client, email="alice@localhost.local", display_name="Alice"
        )
        bob_headers = await _dev_login_headers(
            client, email="bob@localhost.local", display_name="Bob"
        )

        saved = await client.post(
            "/api/v1/history",
            headers=alice_headers,
            json={
                "game_title": "Catan",
                "entry_type": SavedEntryType.QUICK_RECAP.value,
                "prompt_or_heading": "Quick Recap",
                "content_markdown": "# Catan Recap",
                "source": ManualSource.MANUAL_PDF.value,
            },
        )
        alice_history = await client.get("/api/v1/history", headers=alice_headers)
        bob_history = await client.get("/api/v1/history", headers=bob_headers)

    # Assert
    assert saved.status_code == 201
    assert saved.json()["game_id"] == "catan"
    assert len(alice_history.json()["entries"]) == 1
    assert bob_history.json()["entries"] == []


@pytest.mark.anyio
async def test_should_delete_only_own_history_entry_and_return_404_for_other_user_or_missing(
    tmp_path: Path,
) -> None:
    # Arrange
    async with _open_test_api(tmp_path) as (client, _, _):
        alice_headers = await _dev_login_headers(
            client, email="alice@localhost.local", display_name="Alice"
        )
        bob_headers = await _dev_login_headers(
            client, email="bob@localhost.local", display_name="Bob"
        )
        saved = await client.post(
            "/api/v1/history",
            headers=alice_headers,
            json={
                "game_title": "Catan",
                "entry_type": SavedEntryType.QUICK_RECAP.value,
                "prompt_or_heading": "Quick Recap",
                "content_markdown": "# Catan Recap",
                "source": ManualSource.MANUAL_PDF.value,
            },
        )
        entry_id = saved.json()["entry_id"]

        # Act
        bob_delete = await client.delete(f"/api/v1/history/{entry_id}", headers=bob_headers)
        alice_delete = await client.delete(f"/api/v1/history/{entry_id}", headers=alice_headers)
        second_delete = await client.delete(f"/api/v1/history/{entry_id}", headers=alice_headers)
        alice_history = await client.get("/api/v1/history", headers=alice_headers)

    # Assert
    assert bob_delete.status_code == 404
    assert alice_delete.status_code == 204
    assert alice_delete.content == b""
    assert second_delete.status_code == 404
    assert alice_history.json()["entries"] == []


@pytest.mark.anyio
async def test_should_queue_admin_pdf_upload_and_list_pending_queue(tmp_path: Path) -> None:
    # Arrange
    pdf_bytes = _create_sample_pdf_bytes("Rulebook page 1")

    # Act
    async with _open_test_api(tmp_path) as (client, _, _):
        headers = await _dev_login_headers(client)
        upload = await client.post(
            "/api/v1/admin/manuals/upload",
            headers=headers,
            data={"game_title": "Terraforming Mars", "edition": "2nd edition"},
            files={"file": ("../../evil_filename.pdf", pdf_bytes, "application/pdf")},
        )
        pending_list = await client.get("/api/v1/admin/manuals/pending", headers=headers)

    # Assert
    assert upload.status_code == 202
    body = upload.json()
    assert body["game_title"] == "Terraforming Mars"
    assert body["edition"] == "2nd edition"
    assert body["file_key"].startswith("incoming/terraforming-mars-")
    assert body["file_key"].endswith(".pdf")
    assert ".." not in body["file_key"]
    assert (tmp_path / body["file_key"]).read_bytes() == pdf_bytes
    assert len(pending_list.json()["items"]) == 1


@pytest.mark.anyio
async def test_should_reject_non_admin_invalid_pdf_magic_and_oversized_upload(
    tmp_path: Path,
) -> None:
    # Arrange
    settings = ApiSettings(
        auth_mode=AuthMode.DEV_LOCAL,
        auth_secret_key=_TEST_SECRET,
        admin_emails=("boss@localhost.local",),
        allowed_emails=("player@localhost.local",),
        rulebooks_dir=tmp_path,
        max_upload_pdf_bytes=2048,
    )

    # Act
    async with _open_test_api(tmp_path, settings=settings) as (client, _, _):
        regular_headers = await _dev_login_headers(
            client, email="player@localhost.local", display_name="Player"
        )
        admin_headers = await _dev_login_headers(
            client, email="boss@localhost.local", display_name="Boss"
        )

        unauthenticated = await client.post(
            "/api/v1/admin/manuals/upload",
            content=b"not-even-multipart",
            headers={"Content-Type": "text/plain"},
        )
        forbidden = await client.post(
            "/api/v1/admin/manuals/upload",
            headers=regular_headers,
            data={"game_title": "Catan"},
            files={"file": ("catan.pdf", b"%PDF-1.7 valid", "application/pdf")},
        )
        not_a_pdf = await client.post(
            "/api/v1/admin/manuals/upload",
            headers=admin_headers,
            data={"game_title": "Catan"},
            files={"file": ("catan.pdf", b"MZ-not-a-pdf", "application/pdf")},
        )
        too_large = await client.post(
            "/api/v1/admin/manuals/upload",
            headers=admin_headers,
            data={"game_title": "Catan"},
            files={"file": ("catan.pdf", b"%PDF-1.7 " + (b"x" * 3000), "application/pdf")},
        )

    # Assert
    assert unauthenticated.status_code == 401
    assert forbidden.status_code == 403
    assert not_a_pdf.status_code == 400
    assert too_large.status_code == 413


@pytest.mark.anyio
async def test_should_sanitize_internal_storage_and_upstream_ai_errors_without_leaking_details(
    tmp_path: Path,
) -> None:
    # Arrange
    class _FailingManualRepo(InMemoryNoSqlRepository):
        async def list_manuals(self) -> tuple[GameManual, ...]:
            raise StorageOperationError("mongodb://secret-user:secret-pass@internal:27017 failed")

    ai_generator = _FakeAiRuleGenerator(
        fail_with=AiGenerationError("Gemini quota exhausted for key AIzaSecret")
    )

    # Act
    async with _open_test_api(
        tmp_path,
        database=_FailingManualRepo(),
        ai_generator=ai_generator,
    ) as (client, _, _):
        headers = await _dev_login_headers(client)
        storage_err = await client.get("/api/v1/games", headers=headers)
        ai_err = await client.post(
            "/api/v1/games/resolve",
            headers=headers,
            json={"game_title": "Unknown Board Game"},
        )

    # Assert
    assert storage_err.status_code == 503
    assert "secret-pass" not in storage_err.text
    assert "mongodb://" not in storage_err.text

    assert ai_err.status_code == 502
    assert "AIzaSecret" not in ai_err.text


@pytest.mark.anyio
async def test_should_reject_extra_fields_on_request_bodies_with_422(tmp_path: Path) -> None:
    # Arrange / Act
    async with _open_test_api(tmp_path) as (client, _, _):
        headers = await _dev_login_headers(client)
        response = await client.post(
            "/api/v1/history",
            headers=headers,
            json={
                "user_id": "attacker-spoofed-id",
                "game_title": "Catan",
                "entry_type": SavedEntryType.FULL_RULES.value,
                "prompt_or_heading": "Rules",
                "content_markdown": "# Rules",
                "source": ManualSource.MANUAL_PDF.value,
            },
        )

    # Assert
    assert response.status_code == 422


@pytest.mark.anyio
async def test_should_return_404_when_ai_rejects_unknown_game(tmp_path: Path) -> None:
    # Arrange
    ai_generator = _FakeAiRuleGenerator(fail_with=UnknownGameError("blorbxyz"))

    # Act
    async with _open_test_api(tmp_path, ai_generator=ai_generator) as (client, _, _):
        headers = await _dev_login_headers(client)
        response = await client.post(
            "/api/v1/games/resolve",
            headers=headers,
            json={"game_title": "blorbxyz"},
        )

    # Assert
    assert response.status_code == 404
    assert "blorbxyz" in response.json()["detail"]


@pytest.mark.anyio
async def test_should_allow_delete_method_in_cors_preflight_response(tmp_path: Path) -> None:
    # Arrange
    cors_settings = ApiSettings(
        auth_mode=AuthMode.DEV_LOCAL,
        cors_origins=("http://localhost:5173",),
        rulebooks_dir=tmp_path,
    )

    # Act
    async with _open_test_api(tmp_path, settings=cors_settings) as (client, _, _):
        response = await client.options(
            "/api/v1/history/entry-123",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "DELETE",
                "Access-Control-Request-Headers": "Authorization",
            },
        )

    # Assert
    assert response.status_code == 200
    allowed_methods = response.headers.get("access-control-allow-methods", "")
    assert "DELETE" in allowed_methods
