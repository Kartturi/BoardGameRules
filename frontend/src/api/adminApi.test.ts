import { describe, expect, it, vi } from "vitest";

import { listPendingUploads, uploadManualPdf } from "./adminApi";
import { ApiClient } from "./client";

describe("adminApi", () => {
  it("should_send_multipart_form_data_and_omit_blank_edition_when_uploading_pdf", async () => {
    const pdfFile = new File(["%PDF-1.7"], "catan.pdf", { type: "application/pdf" });
    const { client, mockFetch } = createTestClient({
      status: 202,
      responseBody: {
        pending_id: "p-1",
        file_key: "pending/catan.pdf",
        game_title: "Catan",
        edition: "standard",
        status: "pending",
        content_sha256: null,
        error_message: null,
        created_at: "2026-01-01T00:00:00Z",
        processed_at: null,
      },
    });

    await uploadManualPdf(client, {
      file: pdfFile,
      gameTitle: "  Catan  ",
      edition: "   ",
    });

    const { url, init, headers } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/admin/manuals/upload");
    expect(init?.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer admin-jwt");
    expect(headers.has("Content-Type")).toBe(false);
    expect(init?.body).toBeInstanceOf(FormData);

    const formData = init?.body as FormData;
    expect(formData.get("file")).toBe(pdfFile);
    expect(formData.get("game_title")).toBe("Catan");
    expect(formData.has("edition")).toBe(false);
  });

  it("should_include_trimmed_edition_when_provided_in_pdf_upload", async () => {
    const pdfFile = new File(["%PDF-1.7"], "brass.pdf", { type: "application/pdf" });
    const { client, mockFetch } = createTestClient({
      status: 202,
      responseBody: { pending_id: "p-2" },
    });

    await uploadManualPdf(client, {
      file: pdfFile,
      gameTitle: "Brass: Birmingham",
      edition: "  Deluxe Edition  ",
    });

    const formData = getFirstFetchCall(mockFetch).init?.body as FormData;
    expect(formData.get("game_title")).toBe("Brass: Birmingham");
    expect(formData.get("edition")).toBe("Deluxe Edition");
  });

  it("should_list_pending_manual_uploads_from_admin_endpoint", async () => {
    const controller = new AbortController();
    const { client, mockFetch } = createTestClient({
      responseBody: { items: [] },
    });

    await listPendingUploads(client, controller.signal);

    const { url, init } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/admin/manuals/pending");
    expect(init?.method).toBe("GET");
    expect(init?.signal).toBe(controller.signal);
  });
});

function createTestClient(options: { readonly responseBody: unknown; readonly status?: number }) {
  const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(options.responseBody), {
      status: options.status ?? 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const client = new ApiClient({
    baseUrl: "https://api.example.com",
    getToken: () => "admin-jwt",
    fetchImpl: mockFetch,
  });

  return { client, mockFetch };
}

function getFirstFetchCall(mockFetch: ReturnType<typeof vi.fn<typeof fetch>>) {
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, init] = mockFetch.mock.calls[0] ?? [];
  if (!(init?.headers instanceof Headers)) {
    throw new Error("Expected fetch RequestInit.headers to be a Headers instance.");
  }
  return { url, init, headers: init.headers };
}
