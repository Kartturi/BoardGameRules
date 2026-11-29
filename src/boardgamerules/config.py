"""Shared Pydantic Settings base class, path constants, and field validators."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Annotated, Any, Self

from pydantic import AliasChoices, BeforeValidator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    EnvSettingsSource,
    NoDecode,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DOTENV_PATH = PROJECT_ROOT / ".env"


# CONCEPT: [System Design] Twelve-Factor Externalized Configuration with Pydantic Settings
# Reading configuration from environment variables and .env files through a typed, frozen
# BaseSettings model guarantees startup fails fast on missing or invalid settings, while
# keeping direct constructor calls isolated from the host shell during unit tests.
class BaseAppSettings(BaseSettings):
    model_config = SettingsConfigDict(
        allow_inf_nan=False,
        env_file=None,
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
        populate_by_name=True,
    )

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        return (init_settings,)

    @classmethod
    def from_env(
        cls,
        environ: Mapping[str, str] | None = None,
        dotenv_path: Path = DEFAULT_DOTENV_PATH,
    ) -> Self:
        values: dict[str, Any] = {}
        # Passing an explicit `environ` skips DEFAULT_DOTENV_PATH so unit tests stay isolated
        # from a developer's local .env unless a custom dotenv_path is explicitly provided.
        should_read_dotenv = environ is None or dotenv_path != DEFAULT_DOTENV_PATH
        if should_read_dotenv:
            dotenv_source = DotEnvSettingsSource(
                cls,
                env_file=dotenv_path,
                env_file_encoding="utf-8",
                case_sensitive=False,
            )
            values.update(_extract_mapping_values(cls, dotenv_source()))

        if environ is None:
            env_source = EnvSettingsSource(cls, case_sensitive=False)
            values.update(_extract_mapping_values(cls, env_source()))
        else:
            values.update(_extract_mapping_values(cls, environ))

        return cls.model_validate(values)


type OptionalStr = Annotated[str | None, BeforeValidator(_strip_blank_to_none)]
type NonBlankStr = Annotated[str, BeforeValidator(_require_non_blank_str)]
type NonBoolInt = Annotated[int, BeforeValidator(_reject_bool_value)]
type NonBoolFloat = Annotated[float, BeforeValidator(_reject_bool_value)]
type CommaSeparatedTuple = Annotated[
    tuple[str, ...],
    NoDecode,
    BeforeValidator(_parse_comma_separated_tuple),
]


def _strip_blank_to_none(value: object) -> object:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return value


def _require_non_blank_str(value: object) -> object:
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            raise ValueError("Value must be a non-empty string.")
        return stripped
    return value


def _reject_bool_value(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid for numeric settings.")
    return value


def _parse_comma_separated_tuple(value: object) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        return tuple(part.strip() for part in value.split(",") if part.strip())
    if isinstance(value, Sequence) and not isinstance(value, (bytes, bytearray)):
        return tuple(str(item).strip() for item in value if str(item).strip())
    raise ValueError("Expected a comma-separated string or sequence of strings.")


def _extract_mapping_values(
    settings_cls: type[BaseAppSettings],
    raw_values: Mapping[str, Any],
) -> dict[str, Any]:
    lowered_env = {key.lower(): value for key, value in raw_values.items()}
    extracted: dict[str, Any] = {}
    for field_name, field_info in settings_cls.model_fields.items():
        for env_key in _list_env_keys_for_field(field_name, field_info.validation_alias):
            if env_key in lowered_env:
                extracted[field_name] = lowered_env[env_key]
                break
    return extracted


def _list_env_keys_for_field(field_name: str, validation_alias: object) -> tuple[str, ...]:
    keys: list[str] = []
    if isinstance(validation_alias, str):
        keys.append(validation_alias.lower())
    elif isinstance(validation_alias, AliasChoices):
        for choice in validation_alias.choices:
            if isinstance(choice, str):
                keys.append(choice.lower())
    if field_name.lower() not in keys:
        keys.append(field_name.lower())
    return tuple(keys)
