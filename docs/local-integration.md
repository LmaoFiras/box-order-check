# Local pilot integration

The cumulative `boxline-tutorial-v5.patch` was applied to the GitHub `self-hosted-team-server` tree at `b29642818a0938f479e4c2b517da8ed06f8384ce`. The patch's original file hashes matched this tree. The GitHub `main` branch was an ancestor of this branch by 109 commits at the time of comparison.

The local integration branch is `dot-tutorial-pilot-v5`. The existing local v0.25 source folder was preserved separately. Its extraction, spreadsheet, dimension, review and print improvements were adapted to the shared workspace where applicable. The checkout contains the verified GitHub tree and a shallow history because a direct Git clone was unavailable in this environment.

## Included

- Shared workspace with administrator, moderator and salesperson accounts, server-side access checks and private original documents.
- Dark mode and a role-aware first-login tutorial with Skip, progress navigation and Settings → Start tutorial.
- Local PDF, scan and spreadsheet reading, optional administrator-controlled AI reading, per-product cards and guided review with dimension safeguards.
- Customer pages and order history, reorder drafts, automatic job numbers, status colors, hold, delete and restore.
- Administrator-only monthly PO and invoice totals, payment tracking and due-date reminders. Currencies are totaled separately.

## Verification

Run `npm test` and `npm run build`. Run `npm run test:tutorial` after building to check the first-login and replay flows in a real Chromium browser. Run `npm run test:intake` to also import the five fictional PDFs in `test/fixtures/pilot-pdfs` and compare the extracted product fields. Both browser commands create a temporary workspace and browser profile.

## Before live use

- Recheck extraction and printed cards against representative real customer POs and factory requirements. The bundled samples do not establish accuracy for every format.
- Test the optional OpenAI route with an authorized key and approved documents if the company chooses to use it. The local checks did not call OpenAI.
- Choose a host, configure trusted HTTPS and backups, and rehearse restore and role isolation across real devices. See the deployment guide.
- Existing browser-local v0.25 records are not automatically migrated into the shared server. Plan and verify a separate data migration before moving live records.

No changes have been pushed or deployed.
