# Retention on invoices: optional per bill

## The idea

A work order can carry a retention % (money the client holds back from each payment and releases later; GST is still charged on the full amount). Not every bill should hold it back, so retention is now a **tick on each bill**, off unless ticked.

## How to use it

1. Open a draft invoice (Invoices → the bill).
2. In **Deductions and notes**, tick **Hold back retention (10%)** to hold it back on this bill. The line shows how much less is payable now; untick it and the bill has none.
   - The tick appears only when the work order has a retention % (Work orders → the order → "Retention held back (%)").
3. **Save draft** or **Issue invoice**. The PDF prints "Less: retention @ 10%" and "Net payable on this bill" only when retention is held back.

An issued bill shows "Retention held back: 10% (₹…)" or "No retention on this bill".

### After the invoice is issued (Admin)

The invoice stays locked, but retention is not part of the tax invoice: the number, taxable value, GST and invoice total never change. Only "Net payable on this bill" does. So on an issued invoice:

1. **Add retention** (or **Change retention** when it has some) under Deductions and notes.
2. Enter the % (0 removes it) and **why**, for example "Client held 10% when paying". The new payable amount is shown before saving.
3. **Save**. The change is listed under it: date, from → to, reason. Download the PDF again: it shows the new "Less: retention" and "Net payable". The copy already sent to the client is the old one, so send the new PDF or tell them.

Outstanding and "retention held" follow the new figure, so retention the client is holding is not counted as late. It can be changed after a receipt is recorded (receipts count against the invoice total, which does not change). Not on a draft (use the tick) or a cancelled invoice.

## Engineering

- The tick needs no database change. `invoices.retention_pct` already belongs to each bill: a new bill starts at 0 (`src/lib/invoiceData.ts`, `createInvoice`), and the tick sets it to the order's % (or the % the bill already had) when saved (`src/components/invoices/InvoiceView.tsx`, `retPct`). `retention` and `payable` are worked out by `calcInvoice` as before.
- Bills already started before this change keep the % they had: the tick shows as ticked, and can be unticked while they are drafts.
- The work order's help text says retention is offered per bill.
- After issue (`2026-12-invoice-retention.sql`): `invoice_set_retention(p_id, p_pct, p_reason)`, Admin only, works out retention as `taxable × % ÷ 100` and payable as `total − retention − other deduction`, and records the change in `invoice_retention_changes` (from / to % and amount, reason, who, when; read by Admins only, written only by the function). `invoice_guard` has one more door: inside that function (`app.invoicing = 'retention'`) an issued invoice's `retention_pct`, `retention` and `payable` may change, and nothing else.
- Test: `tests/db/invoice-retention.test.mjs` (19 checks).

## Cases covered

- New bill: retention off; ticking shows the order's %, unticking removes it; both are saved with the draft.
- Work order without retention: no tick shown.
- An existing draft with retention: shown ticked, can be unticked.
- Issued: the tick is gone; the PDF and the outstanding / "retention held" figures follow what was saved.
- After issue: Admin only; reason required; 0 to below 100%; no change refused; add, change, remove, each kept in the history; number, taxable, GST, total and issue time unchanged; nothing else can change through that door, and retention cannot be set by hand; allowed after a receipt; refused on drafts and cancelled invoices.

## Not done

- The PDF does not say that the retention was changed after issue; the history is on the invoice screen only.
- Not tried in the browser yet.
