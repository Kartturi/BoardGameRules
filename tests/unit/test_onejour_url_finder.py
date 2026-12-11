"""Unit tests for OneJourOneJeuUrlFinder HTML parsing, title matching, and SSRF safety."""

from __future__ import annotations

import ipaddress

import httpx
import pytest

from boardgamerules.domain.exceptions import DomainValidationError, ExternalRuleFetchError
from boardgamerules.fetcher.onejour_provider import OneJourOneJeuUrlFinder, OneJourSearchConfig

_PUBLIC_IP = (ipaddress.ip_address("93.184.216.34"),)


async def _resolve_public(_host: str, _port: int):
    return _PUBLIC_IP


def _build_search_html(entries: list[tuple[str, str, str]]) -> str:
    cards = "\n".join(
        f'<div class="col-center"><h3 class="mb-0">'
        f'<a class="dark-link" href="{url}" title="{title}">{label}</a>'
        f"</h3></div>"
        for title, label, url in entries
    )
    return f"<html><body><section class='section'>{cards}</section></body></html>"


@pytest.mark.anyio
async def test_should_extract_and_rank_exact_english_rulebook_ahead_of_expansions_and_french_pdfs() -> (  # noqa: E501
    None
):
    # Arrange
    html = _build_search_html(
        [
            (
                "Catan: Explorers & Pirates Rulebook",
                "Catan: Explorers & Pirates Rulebook",
                "https://cdn.1j1ju.com/medias/8d/db/3c-catan-explorers-pirates-rulebook.pdf",
            ),
            (
                "Catan Règle",
                "Catan Règle",
                "https://cdn.1j1ju.com/medias/11/22/33-catan-regle.pdf",
            ),
            (
                "Catan Rulebook",
                "Catan Rulebook",
                "https://cdn.1j1ju.com/medias/7a/18/fd-catan-rulebook.pdf",
            ),
            (
                "7 Wonders Rulebook",
                "7 Wonders Rulebook",
                "https://cdn.1j1ju.com/medias/c8/d6/88-7-wonders-rule.pdf",
            ),
        ]
    )

    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
        finder = OneJourOneJeuUrlFinder(http_client=http_client, resolve_host=_resolve_public)

        # Act
        catan_urls = await finder.find_pdf_urls("Catan")
        wonders_urls = await finder.find_pdf_urls("7 Wonders")

    # Assert
    assert catan_urls == ("https://cdn.1j1ju.com/medias/7a/18/fd-catan-rulebook.pdf",)
    assert wonders_urls == ("https://cdn.1j1ju.com/medias/c8/d6/88-7-wonders-rule.pdf",)


@pytest.mark.anyio
async def test_should_match_accented_apostrophe_ampersand_and_edition_titles_and_prefer_rulebook_over_reference() -> (  # noqa: E501
    None
):
    # Arrange
    html = _build_search_html(
        [
            (
                "Orléans Rulebook",
                "Orléans Rulebook",
                "https://cdn.1j1ju.com/medias/aa/bb/cc-orleans-rulebook.pdf",
            ),
            (
                "The King's Dilemma Rulebook",
                "The King's Dilemma Rulebook",
                "https://cdn.1j1ju.com/medias/dd/ee/ff-kings-dilemma-rulebook.pdf",
            ),
            (
                "Dungeons & Dragons: Rulebook (EN)",
                "Dungeons & Dragons: Rulebook (EN)",
                "https://cdn.1j1ju.com/medias/11/22/44-dnd-rulebook.pdf",
            ),
            (
                "Twilight Imperium: Fourth Edition Living Rules Reference",
                "Twilight Imperium: Fourth Edition Living Rules Reference",
                "https://cdn.1j1ju.com/medias/e0/fd/36-twilight-imperium-reference.pdf",
            ),
            (
                "Twilight Imperium: Fourth Edition Learn To Play",
                "Twilight Imperium: Fourth Edition Learn To Play",
                "https://cdn.1j1ju.com/medias/ad/a7/0b-twilight-imperium-rulebook.pdf",
            ),
        ]
    )

    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
        finder = OneJourOneJeuUrlFinder(http_client=http_client, resolve_host=_resolve_public)

        # Act
        orleans_urls = await finder.find_pdf_urls("Orleans")
        dilemma_urls = await finder.find_pdf_urls("Kings Dilemma")
        dnd_urls = await finder.find_pdf_urls("Dungeons and Dragons")
        ti_urls = await finder.find_pdf_urls("Twilight Imperium")

    # Assert
    assert orleans_urls == ("https://cdn.1j1ju.com/medias/aa/bb/cc-orleans-rulebook.pdf",)
    assert dilemma_urls == ("https://cdn.1j1ju.com/medias/dd/ee/ff-kings-dilemma-rulebook.pdf",)
    assert dnd_urls == ("https://cdn.1j1ju.com/medias/11/22/44-dnd-rulebook.pdf",)
    assert ti_urls == (
        "https://cdn.1j1ju.com/medias/ad/a7/0b-twilight-imperium-rulebook.pdf",
        "https://cdn.1j1ju.com/medias/e0/fd/36-twilight-imperium-reference.pdf",
    )


@pytest.mark.anyio
async def test_should_return_empty_tuple_when_search_only_returns_fuzzy_non_english_or_supplement_hits() -> (  # noqa: E501
    None
):
    # Arrange
    html = _build_search_html(
        [
            (
                "Yummy Yummy Monster Tummy Rulebook",
                "Yummy Yummy Monster Tummy Rulebook",
                "https://cdn.1j1ju.com/medias/42/09/4b-yummy-yummy.pdf",
            ),
            (
                "Mystery Rummy: Jack the Ripper Rulebook",
                "Mystery Rummy: Jack the Ripper Rulebook",
                "https://cdn.1j1ju.com/medias/4c/a0/80-mystery-rummy.pdf",
            ),
            (
                "Taco Cat Goat Cheese Pizza Rulebook",
                "Taco Cat Goat Cheese Pizza Rulebook",
                "https://cdn.1j1ju.com/medias/f1/da/23-taco-cat.pdf",
            ),
            (
                "Chess Règle",
                "Chess Règle",
                "https://cdn.1j1ju.com/medias/00/11/22-chess-regle.pdf",
            ),
            (
                "Hoot Owl Hoot! Rulebook",
                "Hoot Owl Hoot! Rulebook",
                "https://cdn.1j1ju.com/medias/38/c2/ce-hoot-owl-hoot-rulebook.pdf",
            ),
            (
                "Wingspan Automa Rulebook",
                "Wingspan Automa Rulebook",
                "https://cdn.1j1ju.com/medias/79/31/ed-wingspan-automa-rulebook.pdf",
            ),
        ]
    )

    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
        finder = OneJourOneJeuUrlFinder(http_client=http_client, resolve_host=_resolve_public)

        # Act
        rummy_urls = await finder.find_pdf_urls("Rummy")
        chess_urls = await finder.find_pdf_urls("Chess")
        root_urls = await finder.find_pdf_urls("Root")
        wingspan_urls = await finder.find_pdf_urls("Wingspan")
        automa_urls = await finder.find_pdf_urls("Wingspan Automa")

    # Assert
    assert rummy_urls == ()
    assert chess_urls == ()
    assert root_urls == ()
    assert wingspan_urls == ()
    assert automa_urls == ("https://cdn.1j1ju.com/medias/79/31/ed-wingspan-automa-rulebook.pdf",)


@pytest.mark.anyio
async def test_should_filter_non_https_disallowed_hosts_and_accept_uppercase_pdf_with_query_string() -> (  # noqa: E501
    None
):
    # Arrange
    html = _build_search_html(
        [
            ("Catan Rulebook", "Catan Rulebook", "http://cdn.1j1ju.com/medias/11/22/catan.pdf"),
            ("Catan Rulebook", "Catan Rulebook", "javascript:alert(1)"),
            ("Catan Rulebook", "Catan Rulebook", "https://evil.example/catan-rulebook.pdf"),
            (
                "Catan Rulebook",
                "Catan Rulebook",
                "https://cdn.1j1ju.com/medias/ab/cd/catan.PDF?v=2",
            ),
        ]
    )

    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
        finder = OneJourOneJeuUrlFinder(http_client=http_client, resolve_host=_resolve_public)

        # Act
        urls = await finder.find_pdf_urls("Catan")

    # Assert
    assert urls == ("https://cdn.1j1ju.com/medias/ab/cd/catan.PDF?v=2",)


@pytest.mark.anyio
async def test_should_raise_external_rule_fetch_error_when_onejour_returns_error_redirect_or_oversized_html() -> (  # noqa: E501
    None
):
    # Arrange
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _req: httpx.Response(503))
    ) as error_client:
        error_finder = OneJourOneJeuUrlFinder(
            http_client=error_client, resolve_host=_resolve_public
        )
        with pytest.raises(ExternalRuleFetchError, match="HTTP 503"):
            await error_finder.find_pdf_urls("Catan")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda _req: httpx.Response(302, headers={"Location": "https://other.example/"})
        )
    ) as redirect_client:
        redirect_finder = OneJourOneJeuUrlFinder(
            http_client=redirect_client, resolve_host=_resolve_public
        )
        with pytest.raises(ExternalRuleFetchError, match="HTTP 302"):
            await redirect_finder.find_pdf_urls("Catan")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _req: httpx.Response(200, text="x" * 2048))
    ) as huge_client:
        huge_finder = OneJourOneJeuUrlFinder(
            http_client=huge_client,
            config=OneJourSearchConfig(max_html_bytes=1024),
            resolve_host=_resolve_public,
        )
        with pytest.raises(ExternalRuleFetchError, match="exceeds limit"):
            await huge_finder.find_pdf_urls("Catan")

    class _ChunkedHtmlStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"x" * 1500

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _req: httpx.Response(200, stream=_ChunkedHtmlStream()))
    ) as streamed_client:
        streamed_finder = OneJourOneJeuUrlFinder(
            http_client=streamed_client,
            config=OneJourSearchConfig(max_html_bytes=1024),
            resolve_host=_resolve_public,
        )
        with pytest.raises(ExternalRuleFetchError, match="maximum allowed size"):
            await streamed_finder.find_pdf_urls("Catan")

    # SSRF loopback base_url must also fail fast
    with pytest.raises(DomainValidationError):
        OneJourSearchConfig(base_url="http://127.0.0.1:8080")


@pytest.mark.anyio
async def test_should_encode_special_characters_in_search_query_params_safely() -> None:
    # Arrange
    captured_queries: list[str] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        captured_queries.append(request.url.params.get("q", ""))
        return httpx.Response(200, text="<html><body></body></html>")

    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as http_client:
        finder = OneJourOneJeuUrlFinder(http_client=http_client, resolve_host=_resolve_public)

        # Act
        await finder.find_pdf_urls("  Dungeons & Dragons  ")

    # Assert
    assert captured_queries == ["Dungeons & Dragons"]
