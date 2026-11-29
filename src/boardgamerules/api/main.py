"""Uvicorn ASGI entry point for local development and Cloud Run deployment."""

from __future__ import annotations

import uvicorn

from boardgamerules.api.app import create_app
from boardgamerules.api.config import ApiSettings


def main() -> int:
    settings = ApiSettings.from_env()
    uvicorn.run(
        create_app(settings=settings),
        host="0.0.0.0",
        port=settings.port,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
