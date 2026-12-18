# Boxline Order Control

Boxline generates a separate job card for each distinct product in a customer purchase order. The Windows package runs a local service and opens the order desk in the default browser.

## Windows installation

Run `Boxline-Setup-Windows-x64.exe` on 64-bit Windows. Setup installs for the current Windows user and creates desktop and Start menu shortcuts. The Boxline tray icon provides Open and Exit commands. Use the Start menu uninstall shortcut to remove the application.

The installer is unsigned. An organization may require its own approval or signed package. Browser-stored orders remain after uninstalling.

## Working with purchase orders

Select Add purchase order and choose a PDF, image, XLSX, XLSM or CSV. Generation begins after file selection. Each distinct product becomes its own card. Only information present in the PO is populated. Vendor decisions such as joint, flute, scoring and sheet dimensions remain blank when absent.

Review the reasons shown in Review / edit card. Correct the fields and confirm the source details before saving. Length must be at least width. A conflict highlights both fields and blocks saving and printing. Review the printed grid before using it in production.

The print layout follows the supplied reference images. Exact workbook cell definitions and printer settings require the original Excel workbook.

## AI and local extraction

For AI extraction, enable Use OpenAI to read this PO and configure an OpenAI API key. The selected document is sent to OpenAI and API charges may apply. The key is retained for the current local service session. Set the `OPENAI_API_KEY` environment variable before launching the application to configure it on startup. The optional `OPENAI_MODEL` variable selects a compatible model. The default is `gpt-4.1-mini`.

Local text extraction and English OCR are included in the Windows package. OCR accuracy varies with scan quality. AI can also misread documents. Confirm extracted values before production.

## Storage and backup

Orders and source documents are stored in the browser profile used to open Boxline. They do not sync across browsers or computers. Use Export backup regularly and Import backup to merge a backup into another browser profile. Existing order IDs are retained during import. Backups contain the original PO documents and should be handled as business records.

## Development

Use Node.js 22.13 or later and npm.

```sh
npm ci
npm test
npm run dev
npm run build
```

The Vite development and preview servers provide the local AI endpoint. The Windows service in `windows/server.mjs` serves the production build.

## Building Windows setup

On 64-bit Windows, install the app dependencies, build the web app, and run the following PowerShell commands with a directory containing the official Windows x64 Node distribution.

```powershell
node windows/collect-notices.cjs
npm run build
./windows/build-installer.ps1 -NodeDistribution C:/path/to/node-distribution -OutputDirectory C:/path/to/output
```

The .NET Framework C# compiler included with Windows builds the launcher and setup program. The output is a per-user installer containing the app, Node runtime, OCR files and third-party notices.
