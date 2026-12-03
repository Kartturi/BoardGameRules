# Task 14b: PDF Page-1 Cover Thumbnails & Clean Upload Filenames

## Objective
Render a small JPEG cover thumbnail from page 1 of ingested PDF rulebooks, store it safely in MongoDB, display it on Game Library cards and the Rules header, and strip random upload hex suffixes when deriving fallback game titles from filenames.

## Requirements
- Add `render_pdf_cover_thumbnail_data_url(pdf_bytes, max_width=320, jpeg_quality=75)` in `rag/pdf_extractor.py` with byte-size guards and safe `None` fallback.
- Add `cover_image_data_url: str | None = None` to `GameManual` with strict validation allowing only base64 JPEG/PNG data URLs (`<= 200,000` chars), persist in MongoDB (`db/mappers.py`), and expose in `GameSummaryResponse` and `GameManualResponse`.
- Wire thumbnail extraction into both `PdfBatchIngestor` (also stripping trailing `-[0-9a-f]{8}` upload suffixes in `_game_title_from_filename`) and `RuleOrchestrator._resolve_via_internet_fetch`.
- Add `toSafeCoverImageDataUrl` in `gameHelpers.ts` and render the cover thumbnail on the right side of `GameCatalogCard` and in the `RuleReaderPanel` header.
- Cover backend thumbnail extraction/validation and frontend safety/rendering with unit tests.
