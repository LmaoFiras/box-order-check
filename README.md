# Boxline — Order Control

A desktop-friendly shared order intake and verification app for packaging-box production at two factories.

## Current state

The repository now contains the first frontend prototype: a sample order desk with a review queue, purchase-order versus job-order comparison, mismatch warnings, and approve/return interactions. The sample records are **demo data only**. The app does not yet store orders, process uploaded documents, or connect team members.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

## Product workflow

1. Receive an online or paper purchase order and keep its source document attached.
2. Extract order details and compare them with the job card.
3. Hold missing, unreadable, or conflicting details for reviewer attention.
4. Release clean or reviewed jobs to the assigned factory.
5. Keep an audit trail of source documents, checks, corrections, and approvals.

## Planned build steps

- Replace the sample records with persistent shared order records and team sign-in.
- Add order intake and document attachments for PDFs, spreadsheets, and scans.
- Define field comparisons and customer-specific checks from real purchase orders and job cards.
- Add document extraction with a visible correction and exception-review path.
- Pilot with one factory before using it for live production.

Real order forms and examples of past rejection causes will be needed to configure the checks reliably.
