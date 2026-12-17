# Boxline — Order Control

A desktop-friendly order intake and verification prototype for packaging-box production across two factories.

## Current prototype

The order desk supports manual entry and PDF/photo uploads for purchase orders and job cards. It reads text PDFs directly and uses English OCR for scanned PDFs and images. For supported purchase order layouts, it can suggest the buyer company, supplier, PO number, due date, and multiple product lines, including item code, description, dimensions, board ply, print text, and quantity.

Each product line has its own purchase-order and job-card details. Staff can add or remove lines, compare them separately, and attach the approved print artwork/design to the order. Differences or missing dimensions, board, printing, or quantity hold the order for human review. Extracted values are suggestions and should be confirmed against the source documents.

Documents are processed in the browser. The first OCR scan downloads the OCR engine and English language data from a CDN; the source document itself stays in the browser. Order records are saved in this browser's local storage and document files in its IndexedDB. This version does not synchronize across the five-person team or between devices.

The sample orders and names are illustrative. The PO parser is being tuned against actual examples and may need adjustments for other customer templates and scanned layouts. Compare every order with its job card and artwork before live production use.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

## Next build steps

- Tune document reading and comparison rules using more customer layouts, job cards, artwork, and rejection examples.
- Add shared storage, user sign-in, checker assignments, and an audit trail for both factories.
- Pilot the review workflow before using it to release live production jobs.
