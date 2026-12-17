# Boxline — Order Control

A desktop-friendly order intake and verification prototype for packaging-box production.

## Current prototype

The order desk supports manual entry and PDF/photo uploads for purchase orders and job cards. It reads text PDFs directly and uses English OCR for scanned PDFs and images. For supported layouts it can suggest the buyer company, supplier, company contact number, company and supplier TRNs, PO number, due date, payment terms in days, and multiple product lines.

Each PO line includes item code, description, dimensions, board, printing, quantity, rate, and amount. Each line has its own job-card details and its own artwork/design attachment. The app compares production details line by line, checks quantity × rate against line amount, compares the sum of line amounts with the PO total, records tax, and calculates the net total. Missing information or differences are held for human review.

Extracted values are suggestions and staff should confirm them against the PO, job card, and artwork. Documents are processed in the browser. The first OCR scan downloads the OCR engine and English language data from a CDN; the source document itself stays in the browser. Order records are saved in this browser's local storage and document files in its IndexedDB. This version does not synchronize between team members or devices.

The sample orders and names are illustrative. The PO reader is being tuned against actual examples and may need adjustments for other customer templates and scanned layouts.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

## Next build steps

- Tune document reading and comparison rules using more customer layouts, job cards, artwork, and rejection examples.
- Add shared storage, user sign-in, checker assignments, and an audit trail.
- Pilot the review workflow before using it to release live production jobs.
