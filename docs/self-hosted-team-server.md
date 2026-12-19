# Self-hosted Boxline team server

The [deployment guide](deployment.md) is the current reference for the office-server setup and the equivalent private-cloud option. Both use the same Boxline application and one private data volume.

## Team workflow

- **Administrator:** owns the workspace, creates or disables staff accounts, can transfer an entire client between salespeople, can see original POs and financial data, and can move approved work into production.
- **Moderator:** reviews operational details and can approve or return a job with a reason. Either assigned moderator can decide an order; both accounts can work the same queue. Moderators do not see original documents that carry prices or private payment fields.
- **Salesperson:** works on assigned clients, checks submitted job details, and receives returned work for correction. Sales cannot disclose or edit another salesperson's orders or approve their own work.
- **Company progress:** aggregated order counts and overdue work. Aggregates omit client names, documents and payments. Phones show the read-only monitoring view.

## Data

The server keeps one atomic JSON data store and private attachments, rather than browser-local orders. A revision check prevents staff from silently overwriting a more recent decision or change. Use one server process per datastore. To test or move installations, copy the whole private data directory during maintenance, or use the backup and restore scripts described in the deployment guide.

Treat the rollout as a pilot until the owner verifies the five employee accounts, permission boundaries, actual PO formats, two-device workflows, TLS, firewall rules and a backup restoration.
