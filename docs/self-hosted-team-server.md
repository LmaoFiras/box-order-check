# Boxline self-hosted team backend

This branch starts the move to a company-owned deployment. The team API uses Node.js built-ins only; it does not require Supabase or a hosted database service.

## Current scope

The API foundation currently provides:
- One-time administrator bootstrap protected by `BOXLINE_SETUP_TOKEN`.
- Employee login with scrypt password hashes and HttpOnly, SameSite=Strict session cookies.
- Admin-created manager and operator accounts.
- Shared order list, create, update and delete endpoints.
- Operator restriction against changing order status.
- Admin/manager access to employee and order activity lists.
- Server-side JSON persistence under a private data directory.

The existing React screens still use browser localStorage and IndexedDB. The next integration step is to connect the screens and source-document uploads to these API endpoints. Do not deploy this as a finished multi-user application yet.

## Configuration

Copy `.env.example` to `.env`. Set a long, random `BOXLINE_SETUP_TOKEN` before first launch. Set `BOXLINE_DATA_DIR` to a persistent directory outside the public web root if desired. Never commit `.env` or the private data directory.

The first administrator is created by a one-time POST to `/api/team/bootstrap` with `setupToken`, `name`, `email` and a password of at least 12 characters. The setup token is required and the endpoint refuses to initialize a second time.

## API routes

- `GET /api/team/health`
- `POST /api/team/bootstrap`
- `POST /api/team/login`
- `POST /api/team/logout`
- `GET /api/team/me`
- `GET /api/team/users` (admin/manager)
- `POST /api/team/users` (admin)
- `GET /api/team/orders`
- `POST /api/team/orders`
- `PUT /api/team/orders/:id`
- `DELETE /api/team/orders/:id` (admin)
- `GET /api/team/events` (admin/manager)

All protected routes require the session cookie. The API rejects cross-origin write requests. Sessions are held in memory and expire after eight hours; a server restart signs users out.

## Important deployment limitations

This is an integration foundation, not a production release. JSON persistence is intended for the initial self-hosted development stage; before daily business use it must be migrated to a transactional database, source-file storage must be connected, backups and restore must be tested, and authentication/security must receive a full review. Keep the data directory private and never expose the development server directly to the public internet.
