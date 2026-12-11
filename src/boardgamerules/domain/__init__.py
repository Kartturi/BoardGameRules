"""Domain models, contracts, and exceptions for BoardGameRules."""

from boardgamerules.domain.ai import GeneratedRuleAnswer, GeneratedRulebook, QuickRecap
from boardgamerules.domain.contracts import (
    AiRuleGenerator,
    GameManualRepository,
    NoSqlRepository,
    PdfStorage,
    PendingPdfRepository,
    RagEngine,
    RulebookFetcher,
    UserHistoryRepository,
    UserRepository,
)
from boardgamerules.domain.enums import (
    ManualSource,
    ManualStatus,
    PendingPdfStatus,
    SavedEntryType,
)
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    AuthenticationError,
    AuthorizationError,
    AuthProviderUnavailableError,
    BoardGameRulesError,
    DomainValidationError,
    ExternalRuleFetchError,
    HistoryEntryNotFoundError,
    ManualNotFoundError,
    RagIngestionError,
    RulebookNotFoundError,
    StorageOperationError,
    UnknownGameError,
)
from boardgamerules.domain.manual import FetchedRulebook, GameManual, PendingPdfManual
from boardgamerules.domain.rag import RuleAnswer, RuleChunk
from boardgamerules.domain.user import SavedUserEntry, UserProfile
from boardgamerules.domain.validators import compute_pdf_sha256, normalize_game_id

__all__ = [
    "AiGenerationError",
    "AiRuleGenerator",
    "AuthProviderUnavailableError",
    "AuthenticationError",
    "AuthorizationError",
    "BoardGameRulesError",
    "DomainValidationError",
    "ExternalRuleFetchError",
    "FetchedRulebook",
    "GameManual",
    "GameManualRepository",
    "GeneratedRuleAnswer",
    "GeneratedRulebook",
    "HistoryEntryNotFoundError",
    "ManualNotFoundError",
    "ManualSource",
    "ManualStatus",
    "NoSqlRepository",
    "PdfStorage",
    "PendingPdfManual",
    "PendingPdfRepository",
    "PendingPdfStatus",
    "QuickRecap",
    "RagEngine",
    "RagIngestionError",
    "RuleAnswer",
    "RuleChunk",
    "RulebookFetcher",
    "RulebookNotFoundError",
    "SavedEntryType",
    "SavedUserEntry",
    "StorageOperationError",
    "UnknownGameError",
    "UserHistoryRepository",
    "UserProfile",
    "UserRepository",
    "compute_pdf_sha256",
    "normalize_game_id",
]
