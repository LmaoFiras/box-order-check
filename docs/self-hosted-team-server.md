# Boxline self-hosted team workspace

Boxline is being built to run on the company's own office server. It does not require Supabase or a hosted backend provider.

## Implemented in this branch

- First-run administrator setup protected by a one-time `BOXLINE_SETUP_TOKEN`.
- Employee login with scrypt password hashes and HttpOnly, SameSite=Strict session cookies.
- Admin-created manager and operator accounts.
- Shared order records stored on the server, not in browser localStorage.
- Order create/update/delete API with server-side role checks.
- Operators cannot approve orders or create orders in an approved/production state.
- Original purchase orders, job-card files and artwork are uploaded to private server storage.
- Mobile, read-only monitoring dashboard for viewing orders and specifications.
- Browser clients refresh shared orders every five seconds.
- AI reading endpoints require a Boxline login; only admins can configure the server's OpenAI key.
- Standard OCR uses locally bundled Tesseract worker/WASM/language assets; no OCR or font CDN is needed at runtime.

## Run locally

Requirements: Node.js 20 or newer.

1. Install dependencies: `npm ci`.
2. Copy `.env.example` to `.env`.
3. Set a long, random `BOXLINE_SETUP_TOKEN`.
4. Choose a persistent private directory for `BOXLINE_DATA_DIR`.
5. Build the frontend: `npm run build`.
6. Start Boxline: `npm start`.

The server listens on port `4173` by default. Set `PORT` and `HOST` to override it. The default host is `0.0.0.0` so office computers can reach the server over the LAN; use firewall rules to limit access to the office network. Do not expose this HTTP service directly to the public internet.

On first visit, Boxline asks for the setup token and creates the first administrator account. The setup endpoint refuses a second initialization. The admin can then create manager and operator accounts from the Employees section.

## Data location

The default private data directory is `.boxline-data`. It contains:
- `team.json`: employee records, password hashes, orders, and audit events.
- `files/`: uploaded purchase orders, job documents and artwork.

Keep this directory outside any public web root, restrict filesystem permissions, and back it up regularly. Never commit it or the `.env` file.

## Access and security notes

- Office computers use the full Boxline order desk.
- The mobile layout is read-only and intended for monitoring.
- Sessions last eight hours and are held in memory; a server restart signs users out.
- The app currently refreshes shared orders by polling every five seconds.
- The AI API key is server-side only. AI use can incur OpenAI charges.
- Remote phone access is not configured in this branch. Before enabling access outside the office LAN, add HTTPS and a secure remote-access design.

## Not yet a production release

The current store uses atomic JSON-file replacement and a serialized write queue. It is suitable for development and small-scale integration testing, but not yet a substitute for a transactional database under heavy concurrent usage. Before staff rely on Boxline for live operations, complete multi-user conflict handling, backup/restore tests, session hardening, deployment security review, and end-to-end acceptance testing on two or more devices.
