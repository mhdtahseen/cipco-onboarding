# The abstract of a bill

## The idea

A client does not pay a running bill on the invoice alone: every quantity billed has to be shown as work executed. The **abstract** is that proof. It is the detailed view of the invoice: for each line billed, the measurement rows that add up to the quantity billed, with a certification block for the Site Engineer, the company and the client's engineer.

The invoice itself does not change. The abstract is a second document, built **on the invoice** and downloaded with it.

Each bill **continues the abstract of the one before**: a line's sheet shows what earlier bills claimed, what this bill adds, the total to date and the balance of the order. Rows that cannot count yet (equipment listed without a weight, rows kept back) carry to the next bill by themselves.

The only tie to the work order (PO) is that each sheet justifies one line of it: the line gives the rate, the order quantity and the balance.

## How to use it (Admin)

### 1. Build the abstract on the draft invoice

**Work orders → the order → New running bill** opens the draft invoice. Under the items is **Abstract · the measurements behind Bill n**.

Choose a line under **Add measurements to another line of the order**, or press **+ Add measurement** on a line already listed:

| Kind | For | Enter | Works out |
|---|---|---|---|
| **Plate** | Chequer plate, plain plate | Nos, length, breadth, thickness (mm) | kg at 7.85 g/cm³ |
| **Bar / section** | Bar, angle, channel, beam | Nos, length (mm), kg per metre | kg |
| **Listed weight** | Equipment, material by packing list | Nos, weight (kg) | kg |
| **Pipe** | Pipelines billed by inch-dia-metre | Diameter (inch), length (m) | inch-dia-metre |
| **Quantity** | Valves, hose boxes, any count | The quantity | as entered |
| **Note** | The period, a hold-up, the basis of a part claim | Text | nothing; printed under the sheet |

Weight kinds are offered on lines billed in MT or kg; Pipe and Quantity on the others. The weight and the quantity in the line's unit are worked out and shown before saving. They cannot be typed.

**Every change sets the bill's quantity for that line and saves the draft.** The line shows PO quantity, earlier bills, this bill, to date and balance.

**The invoice always follows its abstract.** In the items table a line with measurements shows its quantity as text marked "from the abstract": it is not typed. To change it, change the measurements. A line without measurements is typed as before. If the stored draft is ever behind its abstract, opening the invoice updates and saves it, with a message.

On any row:

- **Reference**: the drawing or mark number, packing list, alignment protocol.
- **Share claimed %**: for part-complete work. 70% of a 10,000 kg machine counts 7 MT.
- **A part of the row above**: lists a component (a coil skid of the coil car) without counting its weight twice.
- **Listed weight left empty**: the equipment is listed now and weighed later. It sits under **Listed, not on this bill yet**, counts nothing, and goes on the bill as soon as its weight is entered (or carries to the next bill).
- **Keep for later** takes a row off this bill and keeps it for the next; **Bill it now** puts it back.
- **Add and add another** keeps the kind, the reference, the sub-section and the thickness / kg per metre / diameter for the next row.
- **Sub-section** (optional): groups a line's rows on its sheet, each group with its own heading and sub-total, for example line 1.10 Loading split into "Equipment, as per the packing list" and "Piping". The invoice keeps one line for the work-order line (same rate and service code); only the abstract shows the split. Pick a name already used on the line or type a new one. Sub-sections print in the order their first row appears; rows without one on a line that has others print first, under "Other". On page 1 each sub-section has a row of its own under the line, in grey and without a PO line number: its quantity on this bill, its amount at the line's rate, and its sheet label (A1, A2). Only the line's own row counts in the total. A line with no sub-sections prints as before.

**Preview the abstract** opens the PDF of the saved draft.

**Folding.** The abstract can be long, so it folds. Press the **Abstract** heading to fold the whole section away (it then shows only how many lines and rows it holds, and whether any equipment still has no weight); the choice is remembered in the browser. Inside, each line shows its summary (PO, earlier, this bill, to date, balance) and folds its rows: press a line to open or fold it, or **Open all lines / Fold all lines**. A line you add to, or edit a row of, opens by itself. Preview, the PDF button and an error message stay visible when it is folded. Folding changes only what is on screen.

### 2. Issue and download

**Issue invoice** checks the bill against its measurements. If a billed line has no measurements, it asks for a reason, and the abstract shows that line as No measurements.

After issuing, **Abstract** (next to PDF) downloads it, and the bill's measurements are locked.

### 3. The next bill

Start the next running bill. Its abstract opens with the rows carried over (equipment weighed since, rows kept back) and each line shows what the earlier bills claimed. Add the new work; the sheet prints earlier, this bill, to date and balance.

### 4. Correcting an issued bill

An issued invoice is locked. **Reopen to correct…** takes it back to a draft with the same number: its measurements unlock, you correct them, and it is issued again as the next revision (docs/INVOICE_REOPEN.md). Or **Cancel** it (its number stays in the register): its measurements are released, and they are on the next bill you start.

## What the abstract prints

Landscape A4 (the abstract of quantities has twelve columns), in the layout of the sample approved on 2026-12-24.

1. **Abstract of quantities**: the two parties and the PO, the bill's details (invoice, work, period, taxable value), then one row per billed line: PO line, description (with its service code), unit, PO quantity, earlier, this bill, to date, balance, rate, amount, measured, and the sheet letter with a tag: **Supported**, **Short x**, **Over x** or **No measurements**. The total row states that it equals the invoice's taxable value (or prints the difference).
2. **One measurement sheet per line**: ruled like a measurement book (long item names and references wrap inside their column; a sheet that runs onto another page repeats its heading as "continued"), with only the columns the line needs (sizes for plates and sections, references where given, diameter and length for pipe), the total measured, and a result box (kept on the same page as its notes): measured, billed this bill, the tag, and the continuation: earlier bills, to date, PO quantity, balance. Notes print under it.
3. **Certification**: Prepared by (Site Engineer), Checked by (the company, with seal and signature unless switched off), Verified by (the client's engineer in charge).

A draft prints DRAFT, a cancelled bill CANCELLED.

## Engineering

- `supabase/migrations/2026-12-abstract.sql`
  - `wo_measurements`: a row belongs to a work-order line (`work_order_item_id`) and to the bill that claims it (`invoice_id`; null = not on a bill yet, which is how rows carry from one bill to the next). `kind`, `label`, `ref`, sizes, `nos`, `unit_wt`, `dia_in`, `length_m`, `pct`, `is_part`, `hold`, and the worked-out `weight_kg` and `qty`.
  - Trigger `wo_measurement_guard`: works out weight and quantity (weights rounded to 2 decimals per row, MT = kg ÷ 1000), refuses a weight row on a line not billed by weight, a line of another work order, and any change to a row on an issued invoice; a row can only be put on a draft bill of its own work order.
  - `invoice_take_measurements(p_invoice)`: Admin, draft only; puts on the draft the unbilled, not-held rows that count: not weight rows without a weight, not lines whose unbilled rows add up to nothing.
  - Trigger `invoice_release_measurements`: a cancelled invoice sets its rows back to not billed. A deleted draft does the same through the foreign key.
  - `invoices.abstract_reason`: why a bill was issued with quantities that differ from its measurements.
- `supabase/migrations/2026-12-abstract-sections.sql`: `wo_measurements.section` (text, empty = none; a blank name is refused). Locked on an issued bill with the rest of the row. `sectionsOf` in `src/lib/abstract.ts` groups the rows; the PDF prints a heading band and a sub-total band per sub-section; the editor groups the rows on screen and offers the line's names. Tests: `tests/payroll/abstract-sections.test.ts` (7), `tests/db/abstract-sections.test.mjs` (6).
  - Admin only (row-level security), like the rest of invoicing.
- `src/lib/abstract.ts`: kinds, `calcRow` (the same sums as the database, for the form), `sumQty` (a line's total, added in whole units of 0.00001 and rounded half up to 3 decimals, as the database rounds it; used by the abstract and the invoice screen alike since 29 Dec 2026, when adding the rows as decimals made 45.5185 round down to 45.518 on the invoice while the abstract said 45.519), `measuredTotal`, `lineStatus`, `abstractLines`, `abstractValue`.
- `src/lib/abstractServer.ts`: gathers an invoice's abstract. `src/lib/pdf/abstract.ts`: the PDF (`splitLine`, `lineTag`).
- Route: `/api/invoices/[id]/abstract` (`?seal=0` leaves the seal off).
- Screen: `src/components/invoices/Measurements.tsx`, shown on the invoice by `InvoiceView.tsx`. After each change `syncMeasurements` calls `invoice_take_measurements`, sets the quantities of the measured lines and saves the draft; a line whose measurements are all removed goes back to nothing on the bill. So that the bill cannot fall behind its abstract: `save` reads the measurement totals from the database at the moment of saving and lays them over the rows (`withMeasured`), whatever the page shows, and `load` does the same and saves once if the stored draft differs (`catchUp`). This closes the case found on 2026-12-25, when a page opened earlier saved its old quantities over newer ones. Per-line "measured", the Abstract button and the issue check are in `InvoiceView.tsx`.
- Tests: `tests/db/abstract.test.mjs` (26), `tests/payroll/abstract.test.ts` (22, including the site notebook's trench cover sheet: 2,682.97 kg).

## Cases covered

- Each kind's sum; a share; a part; a note; equipment without a weight.
- The quantity cannot be typed: it is worked out again on every save.
- A draft takes the unbilled rows that count; kept-back rows, unweighed equipment and lines with nothing measured wait and carry to the next bill.
- Issued: rows locked, nothing can be added. Cancelled or draft deleted: rows released.
- The next bill carries the earlier bills' quantity on each line.
- A billed line without measurements needs a reason at issue and prints as No measurements.
- A page opened before the measurements changed cannot save old quantities over them; a draft found behind its abstract is brought up to date when opened.
- Extra items on a bill (not in the order) appear in the abstract without measurements.
- Before the migration is run, the Abstract section does not show and the route says the migration is needed.

## Not done

- **From Progress** (the user's direction, 2026-12-24): later the source of the abstract is the work reported in the daily progress report, which is entered against the same work-order lines. Not built: today the Admin enters the rows on the invoice.
- **Evidence files** (photos, alignment protocols, packing lists) cannot be attached to a line yet; they go with the bill separately. The sample's "photos / drawing reference" line waits for this.
- **Entry by the Site Engineer** from site, with approval. **Reading a notebook page** with Gemini to fill the rows.
- Not listed in the compliance pack yet: download it from the invoice.
- A part listed under a parent that is still unweighed, on a line that has other weighed rows, goes on the bill with them (it counts nothing): keep it for later, or weigh the parent first.
- Stage shares for part-complete work are a percentage typed per row; there is no set of stages per line.
- Not tried in the browser yet.
