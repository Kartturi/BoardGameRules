# BoardGameRules

An AI-powered **Board Game Rulebook RAG & Assistant Platform** that resolves board game rules via a 3-tier pipeline (`Indexed RAG` $\rightarrow$ `Internet API Fetch + RAG` $\rightarrow$ `AI Fallback Generation`), generates Quick Recaps, answers grounded rulebook questions with page citations, and saves user history.

## Documentation & Links
- **[DESIGN.md](DESIGN.md)**: Architecture, technology stack, and recorded engineering decisions.
- **[CONCEPTS.md](CONCEPTS.md)**: Auto-collected glossary of `[AI Engineering]`, `[System Design]`, and `[Design Pattern]` `# CONCEPT:` annotations across the codebase.
- **[AGENTS.md](AGENTS.md)**: Engineering standards, Clean Code principles, and task workflow.
- **[tasks/README.md](tasks/README.md)**: Active task backlog and completed tasks (`tasks/done/`).

## Quick Commands (`uv`)
```bash
# Run unit tests
uv run pytest

# Run Ruff linter & formatter check
uv run ruff check .
uv run ruff format --check .

# Update or verify CONCEPTS.md glossary
uv run python scripts/collect_concepts.py
uv run python scripts/collect_concepts.py --check
```

## Docker Compose (Full Stack)
```bash
# Copy environment template (optional for local dev_local mode)
cp .env.example .env

# Build and start Frontend, Backend API, Batch PDF Worker, MongoDB, and Qdrant
docker compose up --build
```
- **Frontend UI**: `http://localhost:3000`
- **Backend API**: `http://localhost:8080/health`
- **Qdrant Dashboard**: `http://localhost:6333/dashboard`
- **Batch PDF Drop Folder**: Drop `.pdf` files into `data/rulebooks/incoming/` and the `batch-worker` container will automatically ingest them.

## Rulebook Sources & Attribution
- **Primary Tier-2 Rulebook Discovery**: Queries [`en.1jour-1jeu.com`](https://en.1jour-1jeu.com/rules) on demand via `OneJourOneJeuUrlFinder` (caching ingested manuals in MongoDB/Qdrant to avoid repeat requests), falling back to Tier-3 AI generation when no manual is found. Intended strictly for personal and educational use; all rulebook copyrights belong to their respective publishers.
