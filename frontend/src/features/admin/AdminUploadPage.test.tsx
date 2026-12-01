import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PendingPdfResponse } from "../../api/types";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
}));

import { AppRoutes } from "../../App";
import { AuthProvider } from "../../auth/AuthContext";
import { writeSessionToken } from "../../auth/tokenStorage";
import { AdminUploadPage } from "./AdminUploadPage";

describe("AdminUploadPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_upload_pdf_and_refresh_pending_queue_table_on_success", async () => {
    const user = userEvent.setup();
    let pendingItems: readonly PendingPdfResponse[] = [];
    const uploadedItem: PendingPdfResponse = {
      pending_id: "p-100",
      file_key: "pending/catan.pdf",
      game_title: "Catan",
      edition: "standard",
      status: "pending",
      content_sha256: null,
      error_message: null,
      created_at: "2026-01-15T12:00:00Z",
      processed_at: null,
    };

    const mockFetch = createAdminFetchMock(true, async (url, init) => {
      if (url.endsWith("/api/v1/admin/manuals/pending")) {
        return createJsonResponse({ items: pendingItems });
      }
      if (url.endsWith("/api/v1/admin/manuals/upload") && init?.method === "POST") {
        pendingItems = [uploadedItem];
        return createJsonResponse(uploadedItem, 202);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    writeSessionToken("admin-jwt");
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AuthProvider baseUrl="" fetchImpl={mockFetch}>
          <AdminUploadPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("No pending PDF uploads in the queue.")).toBeInTheDocument();
    });

    const file = new File(["%PDF-1.7"], "catan.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("PDF File"), file);
    await user.type(screen.getByLabelText("Game Title"), "Catan");
    await user.click(screen.getByRole("button", { name: "Upload PDF" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("pending/catan.pdf");
    });
    expect(screen.getByRole("cell", { name: "Catan" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "pending" })).toBeInTheDocument();
  });

  it("should_display_pending_queue_statuses_and_failed_error_messages", async () => {
    const items: readonly PendingPdfResponse[] = [
      {
        pending_id: "p-1",
        file_key: "pending/wingspan.pdf",
        game_title: "Wingspan",
        edition: "Core",
        status: "completed",
        content_sha256: "abc",
        error_message: null,
        created_at: "2026-01-15T12:00:00Z",
        processed_at: "2026-01-15T12:05:00Z",
      },
      {
        pending_id: "p-2",
        file_key: "pending/corrupt.pdf",
        game_title: "Corrupt Manual",
        edition: "standard",
        status: "failed",
        content_sha256: null,
        error_message: "PDF contains no extractable text.",
        created_at: "2026-01-15T12:10:00Z",
        processed_at: "2026-01-15T12:11:00Z",
      },
    ];

    const mockFetch = createAdminFetchMock(true, async (url) => {
      if (url.endsWith("/api/v1/admin/manuals/pending")) {
        return createJsonResponse({ items });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    writeSessionToken("admin-jwt");
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AuthProvider baseUrl="" fetchImpl={mockFetch}>
          <AdminUploadPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("cell", { name: "Wingspan" })).toBeInTheDocument();
    });
    expect(screen.getByText("completed")).toBeInTheDocument();
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByText("PDF contains no extractable text.")).toBeInTheDocument();
  });

  it("should_block_non_admin_user_from_accessing_admin_route", async () => {
    const mockFetch = createAdminFetchMock(false, async (url) => {
      if (url.startsWith("/api/v1/games")) {
        return createJsonResponse({ games: [], total: 0, limit: 24, offset: 0 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    writeSessionToken("regular-jwt");
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AuthProvider baseUrl="" fetchImpl={mockFetch}>
          <AppRoutes />
          <LocationProbe />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent("/games");
    });
    expect(screen.queryByRole("heading", { name: "Admin PDF Upload" })).not.toBeInTheDocument();
  });
});

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="current-location">{location.pathname}</p>;
}

function createAdminFetchMock(
  isAdmin: boolean,
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/v1/auth/config")) {
      return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
    }
    if (url.endsWith("/api/v1/auth/me")) {
      return createJsonResponse({
        user_id: isAdmin ? "u-admin" : "u-user",
        email: isAdmin ? "admin@example.com" : "player@example.com",
        display_name: isAdmin ? "Admin User" : "Regular Player",
        is_admin: isAdmin,
        created_at: "2026-01-01T00:00:00Z",
      });
    }
    return handler(url, init);
  });
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
