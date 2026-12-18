# Boxline team deployment

## Architecture decision

Use Supabase for managed PostgreSQL, employee authentication, private source-file storage, row-level security and realtime order updates. Keep purchase-order extraction in the browser by default; the existing OpenAI path remains optional.

## Current status

The existing application is still a single-browser prototype: order records are stored in localStorage and source files in IndexedDB. The migration in `supabase/migrations/` establishes the shared database and access-control foundation, but the React application is not connected to Supabase yet. Do not invite employees or treat this branch as production until the client integration and acceptance tests are complete.

## Provision the backend

1. Create a Supabase project in the intended business region.
2. Apply `supabase/migrations/202612180001_team_workspace.sql` using the Supabase CLI or SQL Editor.
3. Create the first employee through Supabase Auth, then promote that account to admin in the SQL Editor:

   ```sql
   update public.profiles
   set role = 'admin'
   where id = (
     select id from auth.users where email = 'ADMIN_EMAIL'
   );
   ```

4. Disable public sign-ups in Supabase Auth. Add employees through admin invitations; newly created profiles default to the operator role.
5. Configure the app's public Supabase project URL and publishable/anon key as frontend environment variables when the client integration is added. Never put a Supabase service-role key in frontend variables or commit secrets.
6. Configure the deployed server's OpenAI key only if optional AI reading is enabled. The AI key must remain server-side.

## Intended permissions

- Admin: read and edit all orders, change order status, manage employee roles, delete orders and files.
- Manager: read and edit all orders, change order status and view order history.
- Operator: read and edit shared order details and upload order files; cannot change order status or delete records.
- All order files are private and accessible only to authenticated workspace members with a corresponding order record.

Database policies are the security boundary; frontend visibility alone is not security.

## Required client integration

- Replace localStorage order persistence with Supabase reads and writes.
- Subscribe to order changes so multiple devices refresh without manual reload.
- Preserve existing order IDs, extraction output, review rules and print layout.
- Move source documents and artwork from IndexedDB to the private Storage bucket. Use signed URLs for viewing.
- Add employee sign-in, sign-out, session restoration and role-aware controls.
- Keep local OCR as the default. Invoke the existing server-side OpenAI endpoint only when an employee explicitly enables AI reading.
- Add an explicit loading/error state and avoid silently falling back to private local-only writes when the network is unavailable.

## Acceptance tests before launch

1. Two separate employee accounts on two browsers see the same newly created order.
2. An edit or status change appears on the other browser through realtime updates.
3. An operator cannot change order status or delete an order/file, even by calling the API directly.
4. A manager can change status but cannot manage employee roles or delete orders.
5. An admin can invite employees, change roles and delete records/files.
6. Unauthenticated users cannot read orders, profiles, history or source files.
7. A user cannot fetch a file belonging to an unknown/nonexistent order.
8. Upload, preview and download PDF, image and artwork attachments across devices.
9. AI disabled: PO extraction continues locally without sending the document to OpenAI.
10. AI enabled: extraction uses the server endpoint; API keys never appear in browser storage or network responses.
11. Existing generation, dimensions, arithmetic, review and print tests pass.
12. Backup/restore and audit history are verified before production use.

## Deployment gates

Do not merge to `main` until the CI workflow passes, the Supabase client integration is complete, RLS has been tested with all three roles, and the two-browser acceptance tests pass.
