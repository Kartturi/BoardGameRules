"""Environment-driven configuration and client factories for RAG and persistence."""

from __future__ import annotations

from typing import Any

from google import genai
from pydantic import AliasChoices, Field
from qdrant_client import AsyncQdrantClient

from boardgamerules.config import BaseAppSettings, NonBlankStr, NonBoolInt, OptionalStr
from boardgamerules.rag.embeddings import (
    DeterministicEmbeddingProvider,
    EmbeddingProvider,
    GeminiEmbeddingProvider,
)

_IN_MEMORY_QDRANT_URL = ":memory:"


class RagSettings(BaseAppSettings):
    qdrant_url: NonBlankStr
    qdrant_collection_name: NonBlankStr
    qdrant_vector_size: NonBoolInt = Field(ge=2)
    gemini_embedding_model: NonBlankStr
    gemini_api_key: OptionalStr = Field(default=None, repr=False)
    use_vertexai: bool = Field(
        default=False,
        validation_alias=AliasChoices("GOOGLE_GENAI_USE_VERTEXAI", "use_vertexai"),
    )
    google_cloud_project: OptionalStr = None
    google_cloud_location: OptionalStr = None
    qdrant_api_key: OptionalStr = Field(default=None, repr=False)
    mongodb_uri: OptionalStr = Field(default=None, repr=False)
    mongodb_database: OptionalStr = None


def create_qdrant_client_from_settings(settings: RagSettings) -> AsyncQdrantClient:
    if settings.qdrant_url == _IN_MEMORY_QDRANT_URL:
        return AsyncQdrantClient(location=_IN_MEMORY_QDRANT_URL)
    return AsyncQdrantClient(
        url=settings.qdrant_url,
        api_key=settings.qdrant_api_key,
        check_compatibility=False,
    )


def create_embedding_provider_from_settings(settings: RagSettings) -> EmbeddingProvider:
    if settings.use_vertexai:
        client_kwargs: dict[str, Any] = {"vertexai": True}
        if settings.google_cloud_project:
            client_kwargs["project"] = settings.google_cloud_project
        if settings.google_cloud_location:
            client_kwargs["location"] = settings.google_cloud_location
        genai_client = genai.Client(**client_kwargs)
        return GeminiEmbeddingProvider(
            client=genai_client,
            model=settings.gemini_embedding_model,
            output_dimensionality=settings.qdrant_vector_size,
        )
    if settings.gemini_api_key:
        genai_client = genai.Client(api_key=settings.gemini_api_key)
        return GeminiEmbeddingProvider(
            client=genai_client,
            model=settings.gemini_embedding_model,
            output_dimensionality=settings.qdrant_vector_size,
        )
    return DeterministicEmbeddingProvider(vector_size=settings.qdrant_vector_size)
