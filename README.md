# Boxline — Order Control

Boxline creates a job card from a customer purchase order. Select **Add purchase order**, then choose a PDF, image, XLSX or CSV. Extraction and card generation start automatically. The original PO is stored with the card in the browser.

## Review and production

The generated card carries the extracted customer, PO reference, delivery date and product lines. It copies available dimensions, board and quantity into the job card. Printing, joint and paper combination are populated when explicitly labeled in the source. Unknown specifications are left blank.

Cards with missing specifications, ambiguous outside dimensions, low OCR confidence or detected arithmetic discrepancies are marked **Needs review**. Use **Review / edit card** to correct extraction or add production specifications. Saving a reviewed card requires confirmation against the original PO and passes the available checks. A generated card is not a production release.

Extraction depends on document layout and OCR quality. Check actual customer templates and production requirements before relying on the checks. In particular, sheet dimensions cannot establish box dimensions or scoring specifications.

## Storage

Orders are saved in browser local storage and source documents in IndexedDB. Data does not sync between devices. OCR downloads its English language data from a CDN on first use. The source document is processed in the browser.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

Run the generation and validation tests with `npm test`. Build with `npm run build`.

