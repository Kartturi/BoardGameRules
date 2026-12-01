import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { SavedUserEntryResponse, SaveUserEntryBody } from "../api/types";
import { SaveEntryButton } from "./SaveEntryButton";

describe("SaveEntryButton", () => {
  it("should_transition_from_idle_to_saving_to_disabled_saved_state_on_success", async () => {
    const user = userEvent.setup();
    let resolveSave: ((value: SavedUserEntryResponse) => void) | undefined;
    const onSave = vi.fn(
      () =>
        new Promise<SavedUserEntryResponse>((resolve) => {
          resolveSave = resolve;
        }),
    );

    render(<SaveEntryButton payload={SAMPLE_PAYLOAD} onSave={onSave} />);

    const button = screen.getByRole("button", { name: "Save to History" });
    await user.click(button);

    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();

    resolveSave?.({
      entry_id: "e-1",
      game_id: "catan",
      ...SAMPLE_PAYLOAD,
      created_at: "2026-01-01T00:00:00Z",
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "✓ Saved" })).toBeDisabled();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(SAMPLE_PAYLOAD);
  });

  it("should_show_error_and_allow_retry_when_save_fails", async () => {
    const user = userEvent.setup();
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Database offline"))
      .mockResolvedValueOnce({
        entry_id: "e-2",
        game_id: "catan",
        ...SAMPLE_PAYLOAD,
        created_at: "2026-01-01T00:00:00Z",
      });

    render(<SaveEntryButton payload={SAMPLE_PAYLOAD} onSave={onSave} />);

    await user.click(screen.getByRole("button", { name: "Save to History" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Database offline");
    });

    const retryButton = screen.getByRole("button", { name: "Retry Save" });
    expect(retryButton).toBeEnabled();
    await user.click(retryButton);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "✓ Saved" })).toBeDisabled();
    });
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("should_render_disabled_when_payload_is_null", () => {
    render(<SaveEntryButton payload={null} onSave={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Save to History" })).toBeDisabled();
  });
});

const SAMPLE_PAYLOAD: SaveUserEntryBody = {
  game_title: "Catan",
  entry_type: "quick_recap",
  prompt_or_heading: "Catan — Quick Recap",
  content_markdown: "# Quick Recap",
  source: "manual_pdf",
};
