"""HTTP routers grouped by domain capability."""

from boardgamerules.api.routes.admin import router as admin_router
from boardgamerules.api.routes.auth import router as auth_router
from boardgamerules.api.routes.games import router as games_router
from boardgamerules.api.routes.history import router as history_router

__all__ = [
    "admin_router",
    "auth_router",
    "games_router",
    "history_router",
]
