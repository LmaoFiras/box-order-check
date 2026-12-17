# Boxline — Order Control

A desktop-friendly order intake and verification prototype for packaging-box production across two factories.

## Current prototype

The order desk includes sample records and an intake form for manually entering purchase-order and job-order details. It compares dimensions, board/material, printing, quantity, and delivery date; differences are held for human review.

You can also attach a purchase order and job order as PDFs or images. Digital PDF text is read directly; scanned PDFs and images use English OCR. The app suggests values for the form, and staff should confirm every suggested value against the original. OCR confidence below 80% holds an order for review. Documents can also be entered manually, including paper orders.

Documents are processed in the browser. The first OCR scan downloads the OCR engine and English language data from a CDN; the source document itself stays in the browser. Order records are saved in this browser's local storage and document files in its IndexedDB. This version does not synchronize across the five-person team or between devices.

Sample orders and factory/customer names are illustrative. The checks should be calibrated using real purchase orders, job cards, customer requirements, and rejection examples before live production use.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

## Next build steps

- Tune document reading and comparison rules using real order examples.
- Add shared storage, user sign-in, checker assignments, and an audit trail for both factories.
- Pilot the review workflow before using it to release live production jobs.
