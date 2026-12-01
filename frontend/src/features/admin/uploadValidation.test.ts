import { describe, expect, it } from "vitest";

import { MAX_UPLOAD_PDF_BYTES, validatePdfUploadInput } from "./uploadValidation";

describe("uploadValidation", () => {
  it("should_accept_pdf_with_empty_mime_type_when_filename_ends_with_pdf", () => {
    const fileWithEmptyMime = new File(["%PDF-1.7"], "manual.PDF", { type: "" });

    const error = validatePdfUploadInput({
      file: fileWithEmptyMime,
      gameTitle: "Catan",
      edition: "5th Edition",
    });

    expect(error).toBeNull();
  });

  it("should_reject_non_pdf_oversized_file_or_blank_game_title", () => {
    const txtFile = new File(["hello"], "rules.txt", { type: "text/plain" });
    expect(validatePdfUploadInput({ file: txtFile, gameTitle: "Catan", edition: "" })).toBe(
      "Selected file must have a .pdf extension.",
    );

    const emptyPdf = new File([], "empty.pdf", { type: "application/pdf" });
    expect(validatePdfUploadInput({ file: emptyPdf, gameTitle: "Catan", edition: "" })).toBe(
      "Selected PDF file is empty.",
    );

    const oversizedPdf = new File(["%PDF"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(oversizedPdf, "size", { value: MAX_UPLOAD_PDF_BYTES + 1 });
    expect(validatePdfUploadInput({ file: oversizedPdf, gameTitle: "Catan", edition: "" })).toBe(
      "PDF exceeds the maximum allowed upload size (50 MB).",
    );

    const validPdf = new File(["%PDF"], "catan.pdf", { type: "application/pdf" });
    expect(validatePdfUploadInput({ file: validPdf, gameTitle: "   ", edition: "" })).toBe(
      "Game title is required.",
    );
  });
});
