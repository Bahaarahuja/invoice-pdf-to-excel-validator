# File Map

`core.js`
Shared constants, DOM helpers, money helpers, and basic formatting utilities.

`pdf-reader.js`
PDF.js and OCR page-reading pipeline, including region OCR and raw/layout text extraction.

`text-parsers.js`
Text-layer parsing helpers for party details, line items, and document fields.

`geometry-ocr.js`
Geometry-based parsing, OCR description/item helpers, and cross-mode invoice extraction helpers.

`ocr-parsers.js`
OCR-focused invoice parsing, GSTIN recovery/validation, and the main OCR parser variants up to the V31/V33 flow.

`invoice-ui.js`
Record-table assembly, inline editing, duplicate highlighting, filtering, sorting, and validation rendering.

`excel-export.js`
CSV export for the current records table, including duplicate and validation status columns.

`ocr-anchor-parsers.js`
Anchor-first OCR parsing layers and later parser variants (`v34` through `v42`).

`bootstrap.js`
Multi-file drag-and-drop queue, file processing, and top-level UI control wiring.
