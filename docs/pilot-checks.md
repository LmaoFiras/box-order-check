# Boxline pilot acceptance

## Sample purchase orders

The fictional PDFs are in `test/fixtures/pilot-pdfs`. Run `npm run build` followed by `npm run test:intake` to exercise them through **Add purchase order** in an isolated browser workspace with AI reading off. Check the same fields when replaying other samples. A pass means the checked source fields matched the fixture; production still requires review.

| PO | Expected and observed product lines | Checked |
|---|---:|---|
| 06 Wholesale bulk rate | 3 | Item codes, quantities, three dimensions; price-per-thousand layout |
| 07 Multi-page call-off | 8 | Both pages, item codes, quantities, dimensions and separate release dates |
| 08 Scanned LPO | 3 | Local OCR, item codes, quantities and dimensions; scanned source retained privately |
| 09 Email purchase order | 3 | Items, pieces and dimensions without a table |
| 10 Bundles and centimetres | 3 | Bundles converted to pieces, centimetres converted to millimetres, internal sizes not used as outside measurements |

Missing or uncertain production information is held for review. Do not enter guessed dimensions or use a sample to approve a real production order.

## Team acceptance

1. Start a clean pilot and create five individual accounts: one admin, two moderators and two salespeople.
2. As each salesperson, add a fictional order for a different client. In a second browser, confirm each salesperson sees only their own records, while team progress totals agree. Check that prices, transfers and original PO files are absent in non-admin views.
3. Open the moderator queue. Return one order with a reason and verify Sales sees the reason. Once a different test order has complete, verified specifications, approve it and check the status from a sales login. Open the same version in both moderator accounts; an older decision should not overwrite a newer one.
4. As admin, record a private payment note. Verify it is visible to admin only. Confirm a moderator or salesperson cannot retrieve the original document.
5. On a phone at the same pilot URL, verify read-only monitoring and the same privacy boundaries. Switch the desktop appearance to dark and back, checking it survives a reload.
6. Before live use, rehearse backup/restore and confirm your deployment uses trusted HTTPS. This pilot does not validate the customer's server, real network, printed factory specs, or each of the company's future suppliers.

## Work queue follow-up

- Sales: a returned own-client order appears with the moderator’s reason; another salesperson’s order does not appear. Opening a task selects the exact order.
- Moderator: unverified orders are listed as waiting, and verified orders appear under work that needs a decision.
- Admin: an approved order points to the start-production step, and active production points to the completion step.
- Check **Overdue** around Dubai midnight and check **No due date** against an invalid date. Completed orders never appear in the open work queue. Phone users can locate orders from the work queue, not edit them.

## Import review follow-up

- Import a multi-line PO and use **Review imported cards** to see only that purchase order. The rest of your queue remains under **Show all orders**.
- Try a blank PDF. No job card should be created; the dialog should offer another file or manual entry.
- Try a hybrid purchase order with selectable text on one page and a scan on another. Compare quantities and dimensions against both pages. Mixed and low-confidence reads still need human review.
- With a scan selected, choose **Cancel import** before saving. No PO or job card should be saved.

## Guided review follow-up

- Use a two-line draft with a missing delivery date and a quantity mismatch on the second line. Each checklist button should focus the corresponding field.
- For an internal-size PO, enter the separately provided outside dimensions, then confirm them using the checkbox the checklist opens. Do not copy the internal size into the production fields.
- Checking everything and saving still leaves the card in **Needs review** until a moderator or administrator approves it. Do not display or edit private rate, amount, subtotal or payment fields in a sales account.
