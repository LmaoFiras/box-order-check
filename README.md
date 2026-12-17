# Boxline — Order Control

A desktop-friendly shared order intake and verification app for packaging-box production at two factories.

## Current prototype

The order desk shows example records and includes a working intake form. Enter the customer purchase order and the corresponding job order details; the app compares dimensions, board/material, printing, quantity, and delivery date. Any mismatch is flagged for review. Orders whose entered values match are marked approved.

New entries are saved in the current browser's local storage. This prototype does not yet share data across users or devices, upload source documents, read PDFs/scans, or provide team sign-in. The displayed sample orders and factory/customer names are illustrative only.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

## Planned build steps

- Add purchase-order and job-card file attachments for online and paper orders.
- Add document reading with confidence flags and a correction/review path.
- Configure the checks from actual order fields, customer rules, and rejection examples.
- Replace browser-only storage with shared storage and team accounts for the two factories.
- Pilot before using it to release live production jobs.

Real purchase orders and job cards will help us set the exact fields, accepted tolerances, and customer-specific checks.
