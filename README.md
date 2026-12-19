# Pure Pack Boxes Order Control

Pure Pack Boxes is a team workspace for turning cardboard-box purchase orders into job cards, reviewing them before production, and seeing progress across the office.

- Upload one PO per intake. PDF text and local OCR are supported. An administrator can enable AI reading for the workspace in Settings.
- Check each extracted item against the original order. Missing, uncertain or inconsistent fields must be resolved before production. Internal dimensions do not establish outside dimensions, and sheet dimensions do not establish box dimensions.
- The company's Boxline server stores shared records; use personal admin, moderator or sales accounts rather than a shared login.
- See the [deployment guide](docs/deployment.md) for the office-server and private-cloud options, pilot steps, backup, and restore. Do not use real orders in an unapproved pilot.

## Run a local pilot

Install Node.js 24 LTS and run `npm ci`. Copy `.env.example` to `.env` and set a long, random `BOXLINE_SETUP_TOKEN`. Set `HOST=127.0.0.1` and `BOXLINE_COOKIE_SECURE=0` for a loopback-only HTTP pilot. Run:

```sh
npm test
npm run build
npm run test:tutorial
npm start
```

Open `http://127.0.0.1:4173`. Create the first administrator with the setup token. Keep `.env` and the server's private data directory out of Git.

The browser verification commands require Edge or Chromium. Set `BOXLINE_BROWSER` to the executable path if it is not detected. After building, run `npm run test:intake` to exercise all five fictional pilot PDFs, including the scanned sample, in an isolated workspace. See [local integration notes](docs/local-integration.md) for the integration base and remaining checks.

## Windows download

The standalone Windows x64 launcher opens the workspace in the default browser. Keep the launcher window open while using it. On first launch, copy the setup token from the launcher into the administrator setup form. The workspace starts empty and saves its data under the current Windows user's Local AppData folder.

The launcher runs on the same computer only. The unsigned executable may trigger a Windows SmartScreen warning. See [Windows packaging](docs/windows-package.md) for build and verification instructions.

## Prebuilt Windows preview (legacy ZIP)

For the Windows pilot, extract the whole ZIP, then double-click **Start Pure Pack Boxes Pilot.cmd**. The older **Start Boxline Pilot.cmd** remains available. The pilot needs Node.js 24 LTS but does not need npm downloads. Keep the window open and visit the local address it prints. On the first launch use the setup token printed there to create the admin.

Only test data belongs in this preview. It listens on your own computer, does not deploy anything, and stores pilot records separately from a company installation. AI reading is off by default. Use the role test cases in the deployment guide before selecting a host.

## Daily work queue

Open **My work** for the next step on each open order. Sales sees corrections and PO checks for assigned clients, moderators see verified orders that need a decision, and the administrator sees production handoffs. Use **Overdue** to chase late work and **No due date** to catch missing or unreadable dates. The separate **Team progress** view still shows only workspace totals. On phones, expand the read-only **My work** panel.

## Local PO reading and import review

Boxline opens the PDF engine only when needed. It takes selectable text directly and runs OCR on the scanned pages within a mixed PDF. Recent scans in the same signed-in browser session reuse the OCR worker; it shuts down when idle or when the account changes. Source reading does not approve jobs.

The import dialog distinguishes reading from saving. Cancel before saving if you selected the wrong file. After a successful import, choose **Review imported cards** to focus on that PO’s jobs. A file without any readable product line does not create a blank job. Use a clearer original or enter the details manually. The server still restricts original documents and payments to administrators.

## Guided job-card review

In the job editor, select an item under **Ready for review?** to move to the exact field. The list updates as you correct details. Extra notes from the original import are available separately. Correcting the required fields and confirming the PO sends the card for approval; it does not approve it.

### First time in Boxline

After signing in, the quick tour explains the main steps for your role.
Use **Next** and **Back**, or **Skip tutorial** at any time. Boxline remembers
finishing or skipping on your employee account. To see it again, open
**Settings → Start tutorial**. The tour does not create or change orders.
The phone version explains the read-only monitoring view.

## Workspace settings

Only administrators can open **Settings → AI document reading** and change the workspace setting. When enabled, new POs uploaded by administrators or salespeople are sent to OpenAI for extraction. API charges apply to the configured key. The local reader remains available if the AI request fails.

Settings persist in the private data directory. An API key entered in Settings is stored in **ai-settings.json** there. Restrict the directory to the server account and trusted administrators, including on Windows where file mode bits do not set ACLs. To keep the key out of that file, configure **OPENAI_API_KEY** on the server before enabling AI. Encrypt private backups.

**Monthly sales** offers a print or PDF view and an Excel-compatible CSV download for the selected month and basis. **Change password** and **Start tutorial** are in Settings.
