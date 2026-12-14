
# BoardGameRules

BoardGameRules is an AI-powered assistant for board game rules. Instead of flipping through long PDF rulebooks at the table, you can look up any game to read a clean rules summary, get a 60-second Quick Recap, ask specific rule questions with exact page references, and save useful answers to your personal history.

## How It Finds Rules

Whenever you search for a game, the app works through three tiers in order so that official rulebooks always come first.

First, it checks your **saved library** (Tier 1). If an admin has already uploaded the rulebook PDF or another player has searched for the game before, the rules and indexed pages are already stored in the database and load right away.

If the game is not in the library yet, the app moves to **online rulebook discovery** (Tier 2). It searches the web for the official PDF rulebook, reads and indexes its pages for search, and generates a structured rules summary so that future visits are instant.

Finally, if no official PDF can be found online, the app falls back to **AI generation** (Tier 3). Gemini creates a rules overview from its general knowledge and clearly labels it as **Unverified** so you always know whether an answer comes from an official rulebook or from AI memory.

## Demo

The two-minute demo video walks through all three tiers in action. It starts with a search for *Azul*, which is not yet in the library, so the app fetches the official rulebook online via Tier 2 and saves a structured summary. From there, the demo generates a 60-second Quick Recap with page citations, saves it to personal history, and asks *"How is the initial setup"* to show a grounded answer backed by an exact excerpt from the rulebook.

Next, the demo switches to **Saved History** to show the persisted recap, then demonstrates the admin workflow by uploading an official *Terraforming Mars* PDF that the background worker indexes into the Tier 1 library. Finally, it searches for *Kimble*, a game with no available online PDF, showing how Tier 3 steps in with an AI-generated summary clearly marked as **Unverified**.

https://github.com/user-attachments/assets/699b5911-a5e7-4e8a-b80b-1b0d8c628c1e

## Documentation & Links
- **[DESIGN.md](DESIGN.md)**: Architecture, technology stack, and recorded engineering decisions.
- **[CONCEPTS.md](CONCEPTS.md)**: Auto-collected glossary of `[AI Engineering]`, `[System Design]`, and `[Design Pattern]` `# CONCEPT:` annotations across the codebase.
- **[AGENTS.md](AGENTS.md)**: Engineering standards, Clean Code principles, and task workflow.
- **[tasks/README.md](tasks/README.md)**: Active task backlog and completed tasks (`tasks/done/`).
- **[docs/gcp-deployment.md](docs/gcp-deployment.md)**: Step-by-step GCP Cloud Run deployment, OIDC Workload Identity Federation, Secret Manager, and allowlist setup guide.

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
