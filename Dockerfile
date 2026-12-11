# CONCEPT: [System Design] Multi-Stage Non-Root Container Builds
# Building dependencies in an isolated builder stage with uv and copying only the compiled
# virtual environment into a slim non-root runtime stage keeps production images small,
# deterministic, and free of build tools or local secrets.

FROM python:3.14-slim-bookworm AS builder

COPY --from=ghcr.io/astral-sh/uv:0.13.5 /uv /bin/uv

ENV UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

WORKDIR /app

COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project

COPY src ./src
RUN uv sync --locked --no-dev --no-editable


FROM python:3.14-slim-bookworm AS runtime

ARG APP_UID=1000
ARG APP_GID=1000

ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    RULEBOOKS_DIR=/app/data/rulebooks \
    PORT=8080

RUN groupadd --gid "${APP_GID}" appgroup \
    && useradd --uid "${APP_UID}" --gid "${APP_GID}" --create-home --shell /usr/sbin/nologin appuser \
    && mkdir -p /app/data/rulebooks/incoming /app/data/rulebooks/processed /app/data/rulebooks/failed \
    && chown -R "${APP_UID}:${APP_GID}" /app

COPY --from=builder --chown=${APP_UID}:${APP_GID} /app/.venv /app/.venv

WORKDIR /app
USER appuser


FROM runtime AS batch

ENTRYPOINT ["python", "-m", "boardgamerules.batch.cli"]
CMD ["--base-dir", "/app/data/rulebooks"]


FROM runtime AS api

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request; port = os.environ.get('PORT', '8080'); urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=3).read()"]

CMD ["python", "-m", "boardgamerules.api.main"]
