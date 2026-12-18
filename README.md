# Boxline — Order Control

Boxline creates a job card from a customer purchase order. Select **Add purchase order**, then choose a PDF, image, XLSX or CSV. Extraction and card generation start automatically. The original PO is stored with the card in the browser.

## Review and production

Each distinct PO product line generates its own job card and job number. Cards retain the original PO reference, item code, dimensions and quantity. Unknown production specifications are left blank. Printing uses normal page flow.

When a previously reviewed card matches the customer, item code, description, PO dimensions and board, its production specifications can be reused. The new card identifies the reference and remains subject to review. No universal dimension allowance is assumed.

## AI reading

Enable **Use OpenAI to read this PO** in the intake dialog. Configure an OpenAI API key there for the current server session, or set `OPENAI_API_KEY` before starting the server. The optional `OPENAI_MODEL` environment variable selects a compatible vision and structured-output model. The default is `gpt-4.1-mini`.

AI reading sends the selected PDF, image, XLSX or CSV to OpenAI and may incur API charges. Use it only for documents you are permitted to share with that provider. The key is held by the server and is not saved in the browser. The local extraction path remains available when AI is disabled. XLSM files use local extraction.

The Vite development and preview servers expose the AI endpoint. A separate deployment must host an equivalent server endpoint. This local setup is not a multi-user production service.

Cards with missing specifications, ambiguous outside dimensions, low OCR confidence or detected arithmetic discrepancies are marked **Needs review**. Use **Review / edit card** to correct extraction or add production specifications. Saving a reviewed card requires confirmation against the original PO and passes the available checks. A generated card is not a production release.

Extraction depends on document layout and OCR quality. Check actual customer templates and production requirements before relying on the checks. In particular, sheet dimensions cannot establish box dimensions or scoring specifications. AI can misread documents and cannot establish missing production specifications.

## Storage

Orders are saved in browser local storage and source documents in IndexedDB. Data does not sync between devices. Local OCR downloads its English language data from a CDN on first use. With AI disabled, the source document is processed in the browser.

## Run locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

Run the generation and validation tests with `npm test`. Build with `npm run build`.

