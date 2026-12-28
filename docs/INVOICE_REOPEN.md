# Reopening an issued invoice

## The idea

An issued invoice is locked. But a running bill is often corrected after it goes to the client: their engineer cuts a quantity, a weight arrives, a stage share is agreed. Cancelling the invoice and raising a new one burns an invoice number each time.

**Reopen** takes an issued invoice back to a draft **with the same invoice number**. You correct its items and its abstract, and issue it again. It comes back as **revision 1** (then 2, 3…) of the same invoice. Every reopening is kept: the reason, who, when, and what the invoice was worth before.

## How to use it (Admin)

1. Open the issued invoice. Under Receipts: **Reopen to correct…**, and give the reason (for example "Engineer in charge reduced the erection weight").
2. The invoice is a draft again. A banner says it is reopened and which revision it will be. Its number is unchanged.
3. Correct it: the measurements in the **Abstract** section, the retention tick, the dates, the extra items. Measured lines follow the abstract as on any draft.
4. **Issue invoice**. It asks "Issue CIPCO/…/00n again as revision 1?". No new number is taken.
5. Download the **PDF** and the **Abstract**: both print "(Rev. 1)" beside the invoice number. Send them to the client: the copy sent earlier is out of date.

Under the invoice's heading the history lists each reopening: the date, which revision was reopened, its taxable value then, and the reason.

**Earlier revisions are kept whole.** Beside each entry of that history, **View invoice** and **abstract** open the PDF of that revision exactly as it was issued: its own quantities, amounts and measurement rows, marked with its revision. Nothing you change afterwards touches them. They are for your own reference; the client should hold only the latest revision.

### When it is refused

- **A receipt is recorded** against the invoice. Void it first, or correct the difference in the next bill.
- **A later bill of the same work order exists** (draft or issued). That bill carries this one's quantities as "earlier", so changing this one would make it wrong. Correct the difference in that bill, or cancel it first.

### A reopened invoice that will not be issued again

It cannot be deleted, because its number is in the register. Use **Cancel this invoice…** (in the Totals card while it is reopened): the number stays, marked cancelled, and its measurements are released to the next bill.

### What the law expects

A tax invoice that the client has booked, or that is in a filed GST return, is corrected with a credit or debit note, not by changing it. The app cannot know either of these. Reopen is for the days after issue while the bill is still being agreed. Ask your CA when in doubt.

Retention can be changed on an issued invoice without reopening it (see INVOICE_RETENTION.md): it does not touch the tax figures.

## Engineering

- `supabase/migrations/2026-12-invoice-revisions.sql`: `invoice_reopens.snapshot` (jsonb): at each reopening, the invoice row, its lines and the abstract's measurement rows as issued. `reopen_invoice` is redefined to write it. `invoiceRevision` in `src/lib/abstractServer.ts` reads it; `/api/invoices/[id]?rev=n` and `/api/invoices/[id]/abstract?rev=n` print from it (404 "That revision was not kept" when there is none). The client, work order and project names are read as they are now. The three revisions of the live Bill 1 reopened before this migration were rebuilt by hand on 2026-12-28 and checked against the line quantities recorded at each reopening. Test: `tests/db/invoice-revisions.test.mjs` (10).
- `supabase/migrations/2026-12-invoice-reopen.sql`
  - `invoices.revision` (0 as first issued).
  - `invoice_reopens`: `invoice_id`, the `revision` that was reopened, `reason`, `taxable`, `total`, `lines` (its billed lines then), `issued_at`, `reopened_by`, `reopened_at`. Read by Admins, written only by the function.
  - `reopen_invoice(p_id, p_reason)`: Admin; issued only; a reason of 5 characters or more; no un-voided receipt; no later non-cancelled bill on the work order. Records the reopening, then sets the status to draft and the revision up by one through the `reopen` door of `invoice_guard`, which lets nothing else change.
  - `invoice_guard`: the number and the revision of a draft cannot be changed by hand; a draft with a number cannot be deleted; a draft with a number may be cancelled.
  - `issue_invoice`: a draft that already has a number keeps it (no counter is used).
  - `cancel_invoice`: also accepts a reopened invoice (a draft with a number).
  - This file redefines `invoice_guard`, `issue_invoice` and `cancel_invoice`: run it after `2026-10-invoicing.sql` and `2026-12-invoice-retention.sql` whenever those are run again.
- Measurements: `wo_measurement_guard` locks rows only while their invoice is issued, so reopening unlocks them without any change there.
- Screen: `src/components/invoices/InvoiceView.tsx` (`reopen`, the banner, the history, Cancel on a reopened draft, the issue confirmation).
- PDFs: `src/lib/pdf/invoice.ts` and `src/lib/pdf/abstract.ts` print "(Rev. n)" beside the invoice number.
- Test: `tests/db/invoice-reopen.test.mjs` (22).

## Cases covered

- Reopen keeps the number, raises the revision, records the reopening; items, totals and measurements are editable again.
- The number and revision cannot be typed; a reopened invoice cannot be deleted.
- Issued again: same number, no new number taken, locked again.
- Refused: a draft, a non-Admin, no reason, a receipt recorded, a later bill.
- Reopened twice: both reopenings kept.
- Cancelled from its reopened state: number kept, measurements released.
- An ordinary draft is still deleted, not cancelled.

## Not done

- The revised PDF does not list what changed from the earlier revision; the history is on the invoice screen only.
- A kept revision prints the client's and the work order's details as they are today, not as they were then.
- The compliance pack is checked again at each issue, as for a first issue.
- Not tried in the browser yet.
