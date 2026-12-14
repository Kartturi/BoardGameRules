"""Batch PDF rulebook ingestion job and storage adapters."""

from boardgamerules.batch.cli import main, parse_batch_cli_args, run_batch_once
from boardgamerules.batch.gcs_storage import GcsPdfStorage, create_pdf_storage
from boardgamerules.batch.ingestor import (
    BatchIngestionDependencies,
    BatchIngestionResult,
    PdfBatchIngestor,
)
from boardgamerules.batch.storage import LocalPdfStorage

__all__ = [
    "BatchIngestionDependencies",
    "BatchIngestionResult",
    "GcsPdfStorage",
    "LocalPdfStorage",
    "PdfBatchIngestor",
    "create_pdf_storage",
    "main",
    "parse_batch_cli_args",
    "run_batch_once",
]
