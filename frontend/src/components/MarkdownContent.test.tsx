import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MarkdownContent } from "./MarkdownContent";

describe("MarkdownContent", () => {
  it("should_render_gfm_tables_and_safe_https_links_with_noopener_noreferrer", () => {
    const markdown = [
      "| Resource | Points |",
      "| --- | --- |",
      "| Settlement | 1 |",
      "",
      "Read [Official FAQ](https://example.com/faq) for details.",
    ].join("\n");

    render(<MarkdownContent content={markdown} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Resource" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Settlement" })).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "Official FAQ" });
    expect(link).toHaveAttribute("href", "https://example.com/faq");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("should_strip_raw_html_and_block_javascript_urls_and_remote_images", () => {
    const untrustedMarkdown = [
      "<script>window.pwned = true;</script>",
      '<div onclick="alert(1)">Raw HTML</div>',
      "",
      "[Click me](javascript:alert(1))",
      "",
      "![Tracking Pixel](https://evil.example/pixel.png)",
    ].join("\n");

    const { container } = render(<MarkdownContent content={untrustedMarkdown} />);

    expect(container.querySelector("script")).toBeNull();
    expect(screen.queryByText("Raw HTML")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Click me" })).not.toBeInTheDocument();
    expect(screen.getByText("Click me")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("[Image: Tracking Pixel]")).toBeInTheDocument();
  });
});
