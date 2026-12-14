"""Unit tests validating the GCP Cloud Run CD workflow configuration."""

from __future__ import annotations

import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "deploy-gcp.yml"


def _load_deploy_workflow() -> tuple[dict[object, object], str]:
    raw_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
    parsed = yaml.safe_load(raw_text)
    assert isinstance(parsed, dict)
    return parsed, raw_text


def test_should_configure_keyless_oidc_permissions_and_concurrency_in_deploy_workflow() -> None:
    # Arrange / Act
    workflow, raw_text = _load_deploy_workflow()
    triggers = workflow.get(True)
    deploy_job = workflow["jobs"]["deploy"]

    # Assert
    assert isinstance(triggers, dict)
    assert "workflow_run" in triggers
    assert "workflow_dispatch" in triggers
    assert triggers["workflow_run"]["workflows"] == ["CI"]
    assert triggers["workflow_run"]["branches"] == ["master"]

    assert workflow["permissions"] == {"contents": "read"}
    assert workflow["concurrency"]["cancel-in-progress"] is False

    assert deploy_job["environment"] == "production"
    assert deploy_job["permissions"] == {"contents": "read", "id-token": "write"}
    assert "GCP_SA_KEY" not in raw_text
    assert "credentials_json" not in raw_text


def test_should_build_and_deploy_all_workloads_with_immutable_digests_and_secrets() -> None:
    # Arrange / Act
    workflow, raw_text = _load_deploy_workflow()
    steps = workflow["jobs"]["deploy"]["steps"]
    step_names = [step.get("name", "") for step in steps]
    checkout_step = steps[0]

    # Assert
    assert checkout_step["uses"] == "actions/checkout@v4"
    assert checkout_step["with"]["persist-credentials"] is False
    assert any(step.get("uses", "").startswith("google-github-actions/auth@") for step in steps)

    assert "Build and push backend API image" in step_names
    assert "Build and push batch worker image" in step_names
    assert "Build and push frontend SPA image" in step_names
    assert "Deploy backend Cloud Run service" in step_names
    assert "Deploy frontend Cloud Run service" in step_names
    assert "Deploy batch worker Cloud Run job" in step_names

    assert "gcloud run deploy" in raw_text
    assert "gcloud run jobs deploy" in raw_text
    assert "backend@${BACKEND_DIGEST}" in raw_text
    assert "frontend@${FRONTEND_DIGEST}" in raw_text
    assert "batch-worker@${BATCH_DIGEST}" in raw_text
    assert "MONGODB_URI=mongodb-uri:latest" in raw_text
    assert "QDRANT_API_KEY=qdrant-api-key:latest" in raw_text
    assert "AUTH_SECRET_KEY=auth-secret-key:latest" in raw_text
    assert "GEMINI_API_KEY=gemini-api-key:latest" in raw_text


def test_should_avoid_reserved_port_static_keys_and_script_injection_in_deploy_workflow() -> None:
    # Arrange / Act
    workflow, _ = _load_deploy_workflow()
    steps = workflow["jobs"]["deploy"]["steps"]

    # Assert: never interpolate ${{ ... }} inside run: blocks (script injection defense)
    for step in steps:
        run_script = step.get("run", "")
        if run_script:
            assert "${{" not in run_script, (
                f"Step '{step.get('name')}' must pass GitHub expressions via env:, "
                "not inline ${{ }}"
            )
            assert not re.search(r'^\s*"PORT"\s*:', run_script, flags=re.MULTILINE)


def test_should_enforce_allowlist_and_separate_vertex_ai_location_in_deploy_workflow() -> None:
    # Arrange / Act
    workflow, raw_text = _load_deploy_workflow()
    job_env = workflow["jobs"]["deploy"]["env"]

    # Assert
    assert "ENFORCE_EMAIL_ALLOWLIST" in job_env
    assert "ALLOWED_EMAILS" in job_env
    assert "ADMIN_EMAILS" in job_env
    assert "VERTEX_AI_LOCATION" in job_env
    assert "MAX_UPLOAD_PDF_BYTES" in raw_text
    assert "BACKEND_ORIGIN" in raw_text
