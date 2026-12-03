import { describe, expect, it } from "vitest";

import type { RuleSectionResponse } from "../../api/types";
import {
  countRemainingSections,
  filterRuleSections,
  getVisibleSections,
  hasMoreCatalogGames,
  isSafeHttpUrl,
  toSafeCoverImageDataUrl,
} from "./gameHelpers";

describe("gameHelpers", () => {
  it.each([
    ["https://example.com/rules.pdf", true],
    ["http://localhost:8080/manual", true],
    ["  https://publisher.example/faq  ", true],
    ["javascript:alert(1)", false],
    ["data:text/html,<script>alert(1)</script>", false],
    ["incoming/catan.pdf", false],
    ["/relative/path", false],
    ["", false],
    [null, false],
  ])("should_validate_only_http_and_https_urls_as_safe (%#)", (candidate, expected) => {
    expect(isSafeHttpUrl(candidate)).toBe(expected);
  });

  it("should_filter_sections_by_title_text_or_page_number", () => {
    const sections: readonly RuleSectionResponse[] = [
      {
        chunk_id: "c-1",
        page_number: 2,
        section_title: "Board Setup",
        text: "Place the desert tile in the center.",
      },
      {
        chunk_id: "c-2",
        page_number: 7,
        section_title: "Trading Phase",
        text: "Players may offer domestic or maritime trades.",
      },
      {
        chunk_id: "c-3",
        page_number: null,
        section_title: null,
        text: "Appendix: longest road tie-breaker.",
      },
    ];

    expect(filterRuleSections(sections, "  ")).toHaveLength(3);
    expect(filterRuleSections(sections, "trading")).toEqual([sections[1]]);
    expect(filterRuleSections(sections, "desert")).toEqual([sections[0]]);
    expect(filterRuleSections(sections, "page 7")).toEqual([sections[1]]);
    expect(filterRuleSections(sections, "2")).toEqual([sections[0]]);
    expect(filterRuleSections(sections, "longest road")).toEqual([sections[2]]);
  });

  it("should_slice_sections_and_compute_remaining_and_catalog_pagination_counts", () => {
    const sections: readonly RuleSectionResponse[] = Array.from({ length: 30 }, (_, index) => ({
      chunk_id: `chunk-${index + 1}`,
      page_number: index + 1,
      section_title: `Section ${index + 1}`,
      text: `Rule text ${index + 1}`,
    }));

    const visible = getVisibleSections(sections, 25);
    expect(visible).toHaveLength(25);
    expect(countRemainingSections(sections.length, visible.length)).toBe(5);
    expect(countRemainingSections(10, 25)).toBe(0);
    expect(hasMoreCatalogGames(24, 25)).toBe(true);
    expect(hasMoreCatalogGames(25, 25)).toBe(false);
  });

  it("should_allow_only_safe_base64_jpeg_or_png_cover_image_data_urls", () => {
    expect(toSafeCoverImageDataUrl("data:image/jpeg;base64,/9j/4AAQ==")).toBe(
      "data:image/jpeg;base64,/9j/4AAQ==",
    );
    expect(toSafeCoverImageDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(toSafeCoverImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(toSafeCoverImageDataUrl("https://evil.example/tracker.png")).toBeNull();
    expect(toSafeCoverImageDataUrl("javascript:alert(1)")).toBeNull();
    expect(toSafeCoverImageDataUrl(null)).toBeNull();
  });
});
