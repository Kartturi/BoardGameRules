# Tasks

Each task is defined in a concise markdown file with an **Objective** and **Requirements** list (see [`template.md`](template.md)).

## Completed Tasks (`tasks/done/`)
1. **[Task 1: Project Bootstrap & Architecture Guidelines](done/task_001_project_bootstrap.md)**
2. **[Task 2: Domain Models & Module Contracts](done/task_002_domain_models_and_module_contracts.md)**
3. **[Task 3: NoSQL Database & Repositories](done/task_003_nosql_database_repositories.md)**
4. **[Task 4: RAG Engine & Vector Store Module](done/task_004_rag_engine_and_vector_store.md)**
5. **[Task 5: Batch PDF Ingestion Job](done/task_005_pdf_batch_ingestion_job.md)**
6. **[Task 6: Internet API Rulebook Fetcher Module](done/task_006_internet_rulebook_fetcher.md)**
7. **[Task 7: AI Fallback & Quick Recap Generator Module](done/task_007_ai_fallback_and_recap_generator.md)**
8. **[Task 8: Rule Orchestrator ("Organisation Body")](done/task_008_rule_orchestrator_service.md)**
9. **[Task 9: Backend HTTP API & Google OAuth Login](done/task_009_backend_api_and_google_auth.md)**
10. **[Task 12: GitHub Actions CI Pipeline](done/task_012_github_actions_ci_pipeline.md)**
11. **[Task 14: Centralized Structured Logging](done/task_014_centralized_logging.md)**
12. **[Task 10a: Frontend Foundation, Typed API Client & Auth Shell](done/task_010a_frontend_foundation_and_auth.md)**
13. **[Task 10b: Game Catalog, Rule Resolver & Rulebook Reader](done/task_010b_game_catalog_and_rule_reader.md)**
14. **[Task 10c: Quick Recap Generator & Interactive RAG Q&A with Citations](done/task_010c_quick_recap_and_rag_qa.md)**
15. **[Task 10d: Save Actions, Saved History & Admin PDF Upload](done/task_010d_saved_history_and_admin_upload.md)**
16. **[Task 10: React & TypeScript Frontend UI (Parent Epic)](done/task_010_react_typescript_frontend.md)**
17. **[Task 14a: Saved History Inline Q&A & Workspace Deep-Link](done/task_014a_history_qa_ux.md)**
18. **[Task 14b: PDF Page-1 Cover Thumbnails & Clean Upload Filenames](done/task_014b_pdf_cover_thumbnails.md)**
19. **[Task 14c: AI Anti-Hallucination, Multi-Query Recap & Unofficial Q&A Fallback](done/task_014c_ai_grounding_and_fallback.md)**
20. **[Task 15: Backend Composed Method & Stepdown Pattern Audit](done/task_015_backend_composed_method_audit.md)**
21. **[Task 11: Docker & Docker Compose Containerization](done/task_011_docker_containerization.md)**
22. **[Task 16: 1jour-1jeu.com Primary Rulebook Search Provider](done/task_016_onejour_rulebook_fetcher.md)**
23. **[Task 17: Grounded PDF Rules Summary Synthesis & Transient 503 Retry](done/task_017_grounded_pdf_rules_summary.md)**
24. **[Task 18: Hide Raw Indexed Rulebook Sections & Prepend Latest Q&A](done/task_018_hide_raw_pdf_sections.md)**
25. **[Task 20: Frontend Content-Security-Policy Header](done/task_020_frontend_content_security_policy.md)**
26. **[Task 13: GCP Cloud Run CD Deployment Pipeline](done/task_013_gcp_cd_deployment_pipeline.md)**

## Task Backlog
*(No pending tasks in backlog.)*

## Workflow
When a task is started, the [`task-workflow`](../skills/task-workflow/SKILL.md) and [`pr-review`](../skills/pr-review/SKILL.md) skills run automatically:
1. Checkout branch `feat/task-<number>-<short-slug>`.
2. Draft a design plan and challenge it with a **Devil's Advocate** subagent.
3. Review the design and Devil's Advocate feedback with the user in **Design Mode** until accepted.
4. Implement the solution and unit tests, then verify with `uv run pytest` and `uv run ruff check .`.
5. Run the three-stage PR review: (a) initial AI PR Reviewer subagent, (b) Human PR Review, and (c) post-approval final AI PR Review. Only after all approvals are secured, move the task into `tasks/done/`, rebase/merge onto `master`, and push to GitHub.
