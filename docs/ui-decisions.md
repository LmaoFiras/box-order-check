# Workspace UI decisions

These decisions reflect the requested Pure Pack Boxes workflow. Keep them in place when integrating future changes.

- Team progress shows Open orders, Needs review and In production on the order desk. Do not add an Approved or Ready for production card or filter tab. Approval remains part of the review workflow and can appear as an order status.
- Add purchase order contains the file upload and manual entry. Administrator AI configuration belongs in Settings, under AI document reading. The server controls whether AI reading is enabled for uploads.
- Keep Starting time, Ending time and Current price out of the job-card review, summary and print sheet.
- Job numbers are assigned automatically. Do not add a duplicate editable job-number field to the review form.
- Keep payment terms out of the customer editor and Unpriced lines out of the monthly-sales tables. Payment tracking remains available in Payments.
- Joint and paper colour use their limited choices in review. Keep checkboxes compact, show millimetres with dimensions, and keep length/width validation blocking invalid saves.
- Provide undo for the latest workflow change. A later order edit invalidates that undo, and private order data is preserved.
- Keep hold, delete and return in a separate collapsed section from editing and approval. Completed orders cannot be put on hold. Highlight Needs review.
- Keep Change password and Start tutorial in Settings. AI document reading is an admin-only dropdown with a workspace-wide setting.
- Remove the activity log and stop collecting new activity events. Preserve existing legacy data in the private store.
- Monthly sales includes print, PDF and CSV export for the selected month and basis.

The UI regression tests and workflow tests cover these decisions. Update them alongside any explicitly requested changes.
