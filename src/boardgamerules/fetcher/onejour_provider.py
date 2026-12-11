"""Deterministic rulebook PDF discovery via en.1jour-1jeu.com/rules/search."""

from __future__ import annotations

import logging
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import urlsplit

import httpx

from boardgamerules.domain.exceptions import DomainValidationError, ExternalRuleFetchError
from boardgamerules.domain.validators import require_non_blank
from boardgamerules.fetcher.config import FetcherSettings
from boardgamerules.fetcher.search_provider import RulebookUrlFinder
from boardgamerules.fetcher.url_safety import HostResolver, validate_safe_public_url

_DEFAULT_BASE_URL = "https://en.1jour-1jeu.com"
_DEFAULT_ALLOWED_PDF_HOSTS = ("cdn.1j1ju.com",)
_DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024
_STREAM_CHUNK_BYTES = 65536
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class OneJourSearchConfig:
    base_url: str = _DEFAULT_BASE_URL
    allowed_pdf_hosts: tuple[str, ...] = _DEFAULT_ALLOWED_PDF_HOSTS
    timeout_seconds: float = 15.0
    max_html_bytes: int = _DEFAULT_MAX_HTML_BYTES
    user_agent: str = "BoardGameRules/0.1"

    def __post_init__(self) -> None:
        require_non_blank(self.base_url, "base_url")
        require_non_blank(self.user_agent, "user_agent")
        _validate_base_url(self.base_url)
        object.__setattr__(self, "base_url", self.base_url.strip().rstrip("/"))

        normalized_hosts = tuple(h.strip().lower() for h in self.allowed_pdf_hosts if h.strip())
        if not normalized_hosts:
            raise DomainValidationError("allowed_pdf_hosts must contain at least one host.")
        object.__setattr__(self, "allowed_pdf_hosts", normalized_hosts)

        if isinstance(self.timeout_seconds, bool) or self.timeout_seconds <= 0.0:
            raise DomainValidationError("timeout_seconds must be > 0.")
        if isinstance(self.max_html_bytes, bool) or self.max_html_bytes < 1024:
            raise DomainValidationError("max_html_bytes must be >= 1024.")


# CONCEPT: [Design Pattern] Strategy Pattern (Pluggable Rulebook URL Finders)
# Defining a shared RulebookUrlFinder interface lets the fetcher swap or chain different
# discovery strategies—such as querying a structured rulebook catalog like 1jour-1jeu.com
# first and falling back to Gemini Search—without changing download or PDF verification logic.
class OneJourOneJeuUrlFinder(RulebookUrlFinder):
    def __init__(
        self,
        http_client: httpx.AsyncClient,
        *,
        config: OneJourSearchConfig | None = None,
        resolve_host: HostResolver | None = None,
    ) -> None:
        self._http_client = http_client
        self._config = config or OneJourSearchConfig()
        self._resolve_host = resolve_host

    async def find_pdf_urls(self, game_title: str) -> tuple[str, ...]:
        require_non_blank(game_title, "game_title")
        cleaned_title = game_title.strip()
        html = await self._fetch_search_html(cleaned_title)
        candidates = _extract_h3_pdf_candidates(html, self._config.allowed_pdf_hosts)
        matched_urls = _rank_matching_candidates(cleaned_title, candidates)
        logger.debug(
            "Searched 1jour-1jeu for rulebook PDFs",
            extra={
                "candidate_count": len(candidates),
                "matched_count": len(matched_urls),
            },
        )
        return matched_urls

    async def _fetch_search_html(self, game_title: str) -> str:
        search_url = f"{self._config.base_url}/rules/search"
        await validate_safe_public_url(search_url, resolve_host=self._resolve_host)
        headers = {
            "User-Agent": self._config.user_agent,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        }
        try:
            async with self._http_client.stream(
                "GET",
                search_url,
                params={"q": game_title},
                headers=headers,
                follow_redirects=False,
                timeout=self._config.timeout_seconds,
            ) as response:
                if response.status_code != 200:
                    raise ExternalRuleFetchError(
                        f"1jour-1jeu search failed with HTTP {response.status_code}."
                    )
                _check_html_content_length(
                    response.headers.get("content-length"),
                    self._config.max_html_bytes,
                )
                raw_bytes = await _read_bounded_bytes(response, self._config.max_html_bytes)
                encoding = response.charset_encoding or "utf-8"
                return raw_bytes.decode(encoding, errors="replace")
        except httpx.HTTPError as exc:
            raise ExternalRuleFetchError(f"HTTP error querying 1jour-1jeu: {exc}") from exc


def create_primary_url_finder(
    http_client: httpx.AsyncClient,
    settings: FetcherSettings,
) -> RulebookUrlFinder:
    return OneJourOneJeuUrlFinder(
        http_client=http_client,
        config=OneJourSearchConfig(
            timeout_seconds=settings.http_timeout_seconds,
            user_agent=settings.user_agent,
        ),
    )


@dataclass(frozen=True)
class _CatalogPdfCandidate:
    title: str
    url: str


class _RulebookSearchHtmlParser(HTMLParser):
    def __init__(self, allowed_hosts: tuple[str, ...]) -> None:
        super().__init__(convert_charrefs=True)
        self._allowed_hosts = allowed_hosts
        self._h3_depth = 0
        self._current_href: str | None = None
        self._current_title_attr: str = ""
        self._current_text_parts: list[str] = []
        self.candidates: list[_CatalogPdfCandidate] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lowered = tag.lower()
        if lowered == "h3":
            self._h3_depth += 1
            return
        if lowered == "a" and self._h3_depth > 0 and self._current_href is None:
            attr_map = {k.lower(): (v or "") for k, v in attrs}
            href = attr_map.get("href", "").strip()
            if _is_allowed_pdf_url(href, self._allowed_hosts):
                self._current_href = href
                self._current_title_attr = attr_map.get("title", "").strip()
                self._current_text_parts = []

    def handle_data(self, data: str) -> None:
        if self._current_href is not None:
            self._current_text_parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        lowered = tag.lower()
        if lowered == "a" and self._current_href is not None:
            inner_text = "".join(self._current_text_parts).strip()
            title = self._current_title_attr or inner_text
            if title:
                self.candidates.append(_CatalogPdfCandidate(title=title, url=self._current_href))
            self._current_href = None
            self._current_title_attr = ""
            self._current_text_parts = []
        elif lowered == "h3" and self._h3_depth > 0:
            self._h3_depth -= 1


_NON_ALNUM_PATTERN = re.compile(r"[^a-z0-9]+")
_ARTICLES = frozenset({"the", "a", "an"})
_NON_ENGLISH_WORDS = frozenset(
    {
        "regle",
        "regles",
        "reglement",
        "livret",
        "manuel",
        "francais",
        "notice",
        "anleitung",
        "reglamento",
        "regolamento",
    }
)
_NON_ENGLISH_CODE_SUFFIXES = ("-fr", "_fr", "-de", "_de", "-es", "_es", "-it", "_it", "-vf", "_vf")
_NON_ENGLISH_PAREN_TAGS = ("(fr)", "(de)", "(es)", "(it)", "(vf)")
_SUPPLEMENT_TOKENS = frozenset(
    {"goodie", "promo", "automa", "solo", "appendix", "faq", "errata", "plateau"}
)
_TRAILING_DOCUMENT_PHRASES: tuple[tuple[str, ...], ...] = (
    ("rulebook", "and", "almanac"),
    ("living", "rules", "reference"),
    ("rules", "of", "play"),
    ("rules", "reference"),
    ("learn", "to", "play"),
    ("official", "rules"),
    ("complete", "rules"),
    ("game", "rules"),
    ("rule", "book"),
    ("base", "game"),
    ("revised", "edition"),
    ("rulebook",),
    ("rules",),
    ("rule",),
    ("manual",),
    ("almanac",),
    ("english",),
    ("en",),
    ("revised",),
)
_ORDINAL_WORDS = frozenset(
    {
        "1st",
        "2nd",
        "3rd",
        "4th",
        "5th",
        "6th",
        "7th",
        "8th",
        "9th",
        "first",
        "second",
        "third",
        "fourth",
        "fifth",
    }
)
_EDITION_NUMBERS = frozenset({"1", "2", "3", "4", "5", "6", "7", "8", "9", "ii", "iii", "iv"})
_YEAR_TOKEN_PATTERN = re.compile(r"^(?:19|20)\d{2}$")


def _validate_base_url(base_url: str) -> None:
    parsed = urlsplit(base_url.strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise DomainValidationError("base_url must be a valid HTTPS URL.")
    if parsed.username is not None or parsed.password is not None:
        raise DomainValidationError("base_url cannot contain embedded credentials.")
    if parsed.query or parsed.fragment:
        raise DomainValidationError("base_url cannot contain a query string or fragment.")


def _is_allowed_pdf_url(url: str, allowed_hosts: tuple[str, ...]) -> bool:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return False
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    if parsed.hostname.lower() not in allowed_hosts:
        return False
    return parsed.path.lower().endswith(".pdf")


def _extract_h3_pdf_candidates(
    html: str,
    allowed_hosts: tuple[str, ...],
) -> tuple[_CatalogPdfCandidate, ...]:
    parser = _RulebookSearchHtmlParser(allowed_hosts)
    parser.feed(html)
    parser.close()
    return tuple(parser.candidates)


def _rank_matching_candidates(
    game_title: str,
    candidates: Sequence[_CatalogPdfCandidate],
) -> tuple[str, ...]:
    query_tokens = _normalize_query_tokens(game_title)
    if not query_tokens:
        return ()

    scored: list[tuple[int, int, str]] = []
    for index, candidate in enumerate(candidates):
        if _is_non_english_candidate(candidate.title, candidate.url):
            continue
        raw_tokens = _tokenize_normalized(candidate.title)
        if _contains_unrequested_supplement(raw_tokens, query_tokens):
            continue
        base_tokens = _normalize_candidate_base_tokens(candidate.title)
        if base_tokens != query_tokens:
            continue
        scored.append(
            (_score_matched_candidate(candidate.title, candidate.url), index, candidate.url)
        )

    scored.sort(key=lambda item: (-item[0], item[1]))
    seen: set[str] = set()
    ordered_urls: list[str] = []
    for _, _, url in scored:
        if url not in seen:
            seen.add(url)
            ordered_urls.append(url)
    return tuple(ordered_urls)


def _normalize_query_tokens(text: str) -> tuple[str, ...]:
    tokens = _tokenize_normalized(text)
    if len(tokens) > 1 and tokens[0] in _ARTICLES:
        return tokens[1:]
    return tokens


def _normalize_candidate_base_tokens(title: str) -> tuple[str, ...]:
    tokens = list(_tokenize_normalized(title))
    while tokens:
        stripped = _peel_trailing_qualifier(tokens)
        if stripped is None:
            break
        tokens = stripped
    if len(tokens) > 1 and tokens[0] in _ARTICLES:
        tokens = tokens[1:]
    return tuple(tokens)


def _peel_trailing_qualifier(tokens: list[str]) -> list[str] | None:
    for phrase in _TRAILING_DOCUMENT_PHRASES:
        size = len(phrase)
        if len(tokens) >= size and tuple(tokens[-size:]) == phrase:
            return tokens[:-size]
    if len(tokens) >= 2 and tokens[-1] == "edition" and tokens[-2] in _ORDINAL_WORDS:
        return tokens[:-2]
    if len(tokens) >= 2 and tokens[-2] == "edition" and tokens[-1] in _EDITION_NUMBERS:
        return tokens[:-2]
    if _YEAR_TOKEN_PATTERN.match(tokens[-1]):
        return tokens[:-1]
    return None


def _tokenize_normalized(text: str) -> tuple[str, ...]:
    folded = unicodedata.normalize("NFKD", text)
    ascii_text = "".join(ch for ch in folded if unicodedata.category(ch) != "Mn")
    cleaned = ascii_text.lower().replace("'", "").replace("’", "").replace("&", " and ")
    return tuple(part for part in _NON_ALNUM_PATTERN.split(cleaned) if part)


def _is_non_english_candidate(title: str, url: str) -> bool:
    folded_title = _fold_lower(title)
    if "aide de jeu" in folded_title or any(tag in folded_title for tag in _NON_ENGLISH_PAREN_TAGS):
        return True
    if any(token in _NON_ENGLISH_WORDS for token in _tokenize_normalized(title)):
        return True

    stem = urlsplit(url).path.rsplit("/", 1)[-1].lower().removesuffix(".pdf")
    if stem.endswith(_NON_ENGLISH_CODE_SUFFIXES):
        return True
    return any(token in _NON_ENGLISH_WORDS for token in _tokenize_normalized(stem))


def _fold_lower(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in folded if unicodedata.category(ch) != "Mn").lower()


def _contains_unrequested_supplement(
    candidate_tokens: tuple[str, ...],
    query_tokens: tuple[str, ...],
) -> bool:
    query_set = set(query_tokens)
    return any(token in _SUPPLEMENT_TOKENS and token not in query_set for token in candidate_tokens)


def _score_matched_candidate(title: str, url: str) -> int:
    lowered_title = _fold_lower(title)
    lowered_path = urlsplit(url).path.lower()
    score = 0
    if "reference" in lowered_title or lowered_path.endswith("-reference.pdf"):
        score -= 2
    if any(
        term in lowered_title
        for term in ("rulebook", "rule book", "learn to play", "rules", "manual")
    ):
        score += 3
    if lowered_path.endswith(("-rulebook.pdf", "-rules.pdf", "-rule.pdf")):
        score += 2
    return score


def _check_html_content_length(raw_length: str | None, max_bytes: int) -> None:
    if raw_length is None:
        return
    try:
        declared_size = int(raw_length)
    except ValueError:
        return
    if declared_size > max_bytes:
        raise ExternalRuleFetchError(
            f"Declared HTML Content-Length ({declared_size} bytes) exceeds limit "
            f"({max_bytes} bytes)."
        )


async def _read_bounded_bytes(response: httpx.Response, max_bytes: int) -> bytes:
    chunks = bytearray()
    async for chunk in response.aiter_bytes(chunk_size=_STREAM_CHUNK_BYTES):
        chunks.extend(chunk)
        if len(chunks) > max_bytes:
            raise ExternalRuleFetchError(
                f"Search response exceeds maximum allowed size ({max_bytes} bytes)."
            )
    return bytes(chunks)
