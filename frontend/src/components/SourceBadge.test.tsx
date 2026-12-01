import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SourceBadge } from "./SourceBadge";

describe("SourceBadge", () => {
  it("should_render_official_pdf_web_rulebook_and_ai_unverified_badges", () => {
    const { rerender } = render(<SourceBadge source="manual_pdf" isVerified />);
    expect(screen.getByText("Official PDF")).toBeInTheDocument();
    expect(screen.queryByText("Cached")).not.toBeInTheDocument();

    rerender(<SourceBadge source="internet_api" isVerified fromCache />);
    expect(screen.getByText("Web Rulebook")).toBeInTheDocument();
    expect(screen.getByText("Cached")).toBeInTheDocument();

    rerender(<SourceBadge source="ai_generated" isVerified={false} />);
    expect(screen.getByText("AI-Generated · Unverified")).toBeInTheDocument();

    rerender(<SourceBadge source="manual_pdf" isVerified={false} />);
    expect(screen.getByText("Official PDF · Unverified")).toBeInTheDocument();
  });
});
