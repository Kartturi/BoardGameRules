"""Internet rulebook discovery and SSRF-safe PDF downloading."""

from boardgamerules.fetcher.config import FetcherSettings
from boardgamerules.fetcher.onejour_provider import (
    OneJourOneJeuUrlFinder,
    OneJourSearchConfig,
    create_primary_url_finder,
)
from boardgamerules.fetcher.pdf_downloader import DownloadedPdf, PdfDownloadConfig, PdfDownloader
from boardgamerules.fetcher.rulebook_fetcher import InternetRulebookFetcher, RulebookFetcherConfig
from boardgamerules.fetcher.search_provider import RulebookUrlFinder
from boardgamerules.fetcher.url_safety import validate_safe_public_url

__all__ = [
    "DownloadedPdf",
    "FetcherSettings",
    "InternetRulebookFetcher",
    "OneJourOneJeuUrlFinder",
    "OneJourSearchConfig",
    "PdfDownloadConfig",
    "PdfDownloader",
    "RulebookFetcherConfig",
    "RulebookUrlFinder",
    "create_primary_url_finder",
    "validate_safe_public_url",
]
