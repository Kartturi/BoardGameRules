"""Unit tests for Dockerfiles, docker-compose.yml, .env.example, and Nginx entrypoint."""

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
NGINX_ENTRYPOINT_PATH = REPO_ROOT / "frontend" / "docker" / "25-render-nginx-config.sh"


def _run_nginx_entrypoint(
    conf_path: Path,
    *,
    port: str | None = None,
    backend_origin: str | None = None,
    csp_connect_origin: str | None = None,
) -> subprocess.CompletedProcess[str]:
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "NGINX_CONF_PATH": str(conf_path),
    }
    if port is not None:
        env["PORT"] = port
    if backend_origin is not None:
        env["BACKEND_ORIGIN"] = backend_origin
    if csp_connect_origin is not None:
        env["CSP_CONNECT_ORIGIN"] = csp_connect_origin

    return subprocess.run(
        ["/bin/sh", str(NGINX_ENTRYPOINT_PATH)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_should_exclude_secrets_and_local_artifacts_when_reading_dockerignore_files() -> None:
    # Arrange
    root_ignore = (REPO_ROOT / ".dockerignore").read_text(encoding="utf-8")
    frontend_ignore = (REPO_ROOT / "frontend" / ".dockerignore").read_text(encoding="utf-8")

    # Act
    root_lines = {line.strip() for line in root_ignore.splitlines() if line.strip()}
    frontend_lines = {line.strip() for line in frontend_ignore.splitlines() if line.strip()}

    # Assert
    for expected in (".env", ".env.*", ".git", ".venv", "data/", "frontend/", "tests/"):
        assert expected in root_lines
    for expected in (".env", ".env.*", ".git", "node_modules", "dist"):
        assert expected in frontend_lines


def test_should_configure_non_root_cloud_run_defaults_when_inspecting_dockerfiles() -> None:
    # Arrange
    backend_dockerfile = (REPO_ROOT / "Dockerfile").read_text(encoding="utf-8")
    frontend_dockerfile = (REPO_ROOT / "frontend" / "Dockerfile").read_text(encoding="utf-8")

    # Act
    backend_users = re.findall(r"^USER\s+(\S+)", backend_dockerfile, flags=re.MULTILINE)
    frontend_users = re.findall(r"^USER\s+(\S+)", frontend_dockerfile, flags=re.MULTILINE)

    # Assert
    assert backend_users and all(user not in {"root", "0"} for user in backend_users)
    assert "EXPOSE 8080" in backend_dockerfile
    assert "RULEBOOKS_DIR=/app/data/rulebooks" in backend_dockerfile
    assert "FROM runtime AS batch" in backend_dockerfile
    assert "FROM runtime AS api" in backend_dockerfile
    assert "HEALTHCHECK" in backend_dockerfile

    assert "nginxinc/nginx-unprivileged" in frontend_dockerfile
    assert not frontend_users or all(user not in {"root", "0"} for user in frontend_users)
    assert "EXPOSE 8080" in frontend_dockerfile
    assert "25-render-nginx-config.sh" in frontend_dockerfile
    assert "HEALTHCHECK" in frontend_dockerfile


def test_should_wire_all_services_healthchecks_and_loopback_ports_in_compose() -> None:
    # Arrange
    compose_path = REPO_ROOT / "docker-compose.yml"

    # Act
    compose = yaml.safe_load(compose_path.read_text(encoding="utf-8"))
    services = compose["services"]
    volumes = compose["volumes"]

    # Assert
    assert set(services.keys()) == {"mongodb", "qdrant", "backend", "batch-worker", "frontend"}
    assert set(volumes.keys()) >= {"mongodb_data", "qdrant_storage"}

    assert "GLIBC_TUNABLES=glibc.pthread.rseq=0" in services["mongodb"]["environment"]
    for service_name, service in services.items():
        if service_name != "batch-worker":
            assert "healthcheck" in service, f"{service_name} missing healthcheck"
        for port_mapping in service.get("ports", []):
            assert str(port_mapping).startswith("127.0.0.1:"), (
                f"{service_name} port must bind to 127.0.0.1: {port_mapping}"
            )

    for app_service_name in ("backend", "batch-worker"):
        env = services[app_service_name]["environment"]
        assert env["MONGODB_URI"] == "mongodb://mongodb:27017"
        assert "MONGODB_DATABASE" in env
        assert env["QDRANT_URL"] == "http://qdrant:6333"
        assert "QDRANT_COLLECTION_NAME" in env
        assert "QDRANT_VECTOR_SIZE" in env
        assert "GEMINI_EMBEDDING_MODEL" in env
        assert env["RULEBOOKS_DIR"] == "/app/data/rulebooks"
        assert "./data/rulebooks:/app/data/rulebooks" in services[app_service_name]["volumes"]
        assert services[app_service_name]["depends_on"]["mongodb"]["condition"] == "service_healthy"
        assert services[app_service_name]["depends_on"]["qdrant"]["condition"] == "service_healthy"

    assert services["backend"]["environment"]["PORT"] == "8080"
    assert services["frontend"]["environment"]["BACKEND_ORIGIN"] == "http://backend:8080"
    assert services["frontend"]["depends_on"]["backend"]["condition"] == "service_healthy"


def test_should_document_local_docker_and_gcp_cloud_run_variables_when_parsing_env_example() -> (
    None
):
    # Arrange
    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    documented_keys = set(re.findall(r"^([A-Z0-9_]+)=", env_example, flags=re.MULTILINE))

    # Act
    required_keys = {
        "GEMINI_API_KEY",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_CLOUD_LOCATION",
        "GEMINI_MODEL",
        "GEMINI_EMBEDDING_MODEL",
        "QDRANT_URL",
        "QDRANT_API_KEY",
        "QDRANT_COLLECTION_NAME",
        "QDRANT_VECTOR_SIZE",
        "MONGODB_URI",
        "MONGODB_DATABASE",
        "RULEBOOKS_DIR",
        "GCS_RULEBOOKS_BUCKET",
        "BATCH_POLL_INTERVAL_SECONDS",
        "LOG_LEVEL",
        "LOG_FORMAT",
        "AUTH_MODE",
        "GOOGLE_OAUTH_CLIENT_ID",
        "AUTH_SECRET_KEY",
        "ADMIN_EMAILS",
        "ENFORCE_EMAIL_ALLOWLIST",
        "ALLOWED_EMAILS",
        "CORS_ORIGINS",
        "PORT",
        "BACKEND_PORT",
        "FRONTEND_PORT",
        "BACKEND_ORIGIN",
        "CSP_CONNECT_ORIGIN",
    }

    # Assert
    missing = required_keys - documented_keys
    assert not missing, f"Missing keys in .env.example: {sorted(missing)}"


def test_should_render_nginx_proxy_config_and_strip_trailing_slash_when_backend_origin_is_set(
    tmp_path: Path,
) -> None:
    # Arrange
    conf_path = tmp_path / "default.conf"

    # Act
    result = _run_nginx_entrypoint(
        conf_path,
        port="9090",
        backend_origin="https://api.boardgamerules.example/",
    )
    rendered = conf_path.read_text(encoding="utf-8")

    # Assert
    assert result.returncode == 0, result.stderr
    assert "listen 9090;" in rendered
    assert "location /api/ {" in rendered
    assert "proxy_pass https://api.boardgamerules.example;" in rendered
    assert "proxy_pass https://api.boardgamerules.example/;" not in rendered
    assert "client_max_body_size 52m;" in rendered
    assert "proxy_request_buffering off;" in rendered
    assert "Cross-Origin-Opener-Policy" in rendered
    assert "same-origin-allow-popups" in rendered
    assert "location = /health {" in rendered
    assert "try_files $uri $uri/ /index.html;" in rendered


def test_should_render_static_spa_nginx_config_when_backend_origin_is_empty(
    tmp_path: Path,
) -> None:
    # Arrange
    conf_path = tmp_path / "default.conf"

    # Act
    result = _run_nginx_entrypoint(conf_path, backend_origin="")
    rendered = conf_path.read_text(encoding="utf-8")

    # Assert
    assert result.returncode == 0, result.stderr
    assert "listen 8080;" in rendered
    assert "location /api/" not in rendered
    assert "proxy_pass" not in rendered
    assert "location = /health {" in rendered
    assert "try_files $uri $uri/ /index.html;" in rendered


def test_should_render_csp_header_in_all_three_blocks_and_append_csp_connect_origin(
    tmp_path: Path,
) -> None:
    # Arrange
    conf_path = tmp_path / "default.conf"

    # Act
    result = _run_nginx_entrypoint(
        conf_path,
        csp_connect_origin="https://api.boardgamerules.example/",
    )
    rendered = conf_path.read_text(encoding="utf-8")

    # Assert
    assert result.returncode == 0, result.stderr
    assert "${CSP_POLICY}" not in rendered
    assert "try_files $uri =404;" in rendered
    assert "try_files $uri $uri/ /index.html;" in rendered
    csp_matches = re.findall(r'add_header Content-Security-Policy "([^"]+)" always;', rendered)
    assert len(csp_matches) == 3
    policy = csp_matches[0]
    assert all(match == policy for match in csp_matches)
    assert "script-src 'self' https://accounts.google.com/gsi/client;" in policy
    assert "unsafe-eval" not in policy
    expected_connect = (
        "connect-src 'self' https://accounts.google.com/gsi/ https://api.boardgamerules.example"
    )
    assert expected_connect in policy


@pytest.mark.parametrize(
    ("port", "backend_origin", "csp_connect_origin"),
    [
        ("0", "", ""),
        ("70000", "", ""),
        ("abc", "", ""),
        ("8080", "http://backend:8080; return 200;", ""),
        ("8080", "http://backend:8080\nreturn 200;", ""),
        ("8080", "http://backend:8080/api", ""),
        ("8080", "ftp://backend:8080", ""),
        ("8080", "", "https://api.example.com; script-src 'unsafe-inline'"),
        ("8080", "", "https://api.example.com/v1"),
        ("8080", "", "javascript:alert(1)"),
    ],
)
def test_should_fail_fast_when_nginx_entrypoint_receives_invalid_port_or_origin(
    tmp_path: Path,
    port: str,
    backend_origin: str,
    csp_connect_origin: str,
) -> None:
    # Arrange
    conf_path = tmp_path / "default.conf"

    # Act
    result = _run_nginx_entrypoint(
        conf_path,
        port=port,
        backend_origin=backend_origin,
        csp_connect_origin=csp_connect_origin,
    )

    # Assert
    assert result.returncode != 0
    assert not conf_path.exists()
