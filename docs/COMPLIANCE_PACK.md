# Compliance pack (per invoice)

**Where:** Invoices → open a bill that has a project → **Compliance pack**. Admin only.
**Built:** 6 Dec 2026 (migrations `2026-12-compliance-pack.sql`, `2026-12-pt-company.sql`). This guide was first written on 18 Dec 2026, with the "View all (PDF)" change.

## Why it was built
The client's HR asks for the same papers with every RA bill (12 at first, 13 since ESI was added on 29 Dec 2026), to check that the people on the job are paid and covered properly. Collecting them by hand each month was slow and easy to get wrong. The pack builds what the app already knows (registers, slips, attendance), holds the uploads it cannot make (challans, receipts, the signed undertaking), and will not let a bill go out incomplete without a stated reason.

## What is in a pack

| No. | Item | Where it comes from |
|---|---|---|
| 1 | Undertaking | **Filled-in copy to sign (PDF)** in JSL's format, one per bill naming all its salary months, then upload the signed copy |
| 2 | Form IV (employee register) | Made from Employees (PDF and Excel) |
| 3 | Form I (wages register) | Made from the approved payroll (PDF and Excel) |
| 4 | Proof of salary payment | A **salary summary per month**, then the payments table from Payroll, then the uploaded bank proofs (blacked out before upload). A proof is **uploaded once for the project and month** and every bill that covers the month uses it |
| 5 | Pay slips | Made from the approved payroll |
| 6 | Recoveries | Made from advances and deductions |
| 7 | Attendance Register (Form No. 14) | Made from the attendance sheet, in the client's muster-roll format |
| 8 | PF challan, ECR, receipt | The papers attached to the PF payment in Payroll → Statutory, or uploaded here per month; or a signed exemption note while the company is PF exempt (Company page) |
| 9 | ESI contribution statement, challan and receipt | The ESI statement (made), plus the **challan, contribution statement and payment receipt attached to the ESI payment in Payroll → Statutory**. Not applicable when nobody on the payroll of those months is covered (docs/ESI.md) |
| 10 | Professional Tax payments, challans and receipt | The PT statement (made), plus the **challan and payment receipt attached to the PT payment in Payroll → Statutory**. Nothing is uploaded in the pack: each month shows the papers found there, or an "Add in Payroll → Statutory" button that opens that project and month |
| 11 | Bonus | Each month's statutory bonus payments with their UTR, then the proofs (Payroll → Statutory → Statutory bonus, docs/BONUS.md). With no bonus in the bill: a signed note (no bonus paid) |
| 12 | Bonus register | Form C for each month with bonus lines (docs/BONUS.md). With no bonus in the bill: a signed note |
| 13 | Left workmen and F&F | Made from exits and settlements. For someone who left without notice, the absence notices sent to them come before their settlement |

## How to use it
1. Open the bill and go to **Compliance pack**. The salary months are set from the bill (the month after the project's previous pack, up to the month before this bill) and can be changed.
2. Each item shows **Ready**, **Missing** or **Not applicable**, with what is missing.
3. Upload what is asked for, month by month. Click a file to open it in the viewer; the arrows step through that item's other files.
   - **Payment proofs are shared.** A proof belongs to the project and the salary month, not to one bill. A bill raised again after a cancellation, or a second bill covering the same month, already has it. Replacing or removing a proof changes it for every bill that covers that month (the pack says so before removing). The signed undertaking stays with its own bill.
4. **View all (PDF)** on an uploaded item opens that item as a whole in one PDF:
   - **Item 9 (PT):** the PT statement for the pack's months, then every PT challan and receipt (from Payroll → PF / ESI and from the uploads here), month after month.
   - **Item 4:** the payments table, then every proof.
   - **Item 8:** every PF challan, ECR and receipt (when the company is PF registered).
   - **Item 1:** the signed undertaking. **Filled-in copy to sign (PDF)** gives it ready to print: the client, the work order, the bill and the salary months, then numbered declarations read from the same records as the registers (people on the register, wages payable and paid for each month, PF, ESI, professional tax with challan numbers and dates, bonus, who left and whether their settlement is paid). It states what the records show and no more: a wage not yet paid, a contribution not yet remitted or a payroll not approved is printed as such, so read it before signing. It is never stamped by the app: print it, sign and seal it, and upload the signed copy. Where the client has its own format, upload that as before.
5. **PDF** / **Excel** on a made item opens just that item. **Download pack (PDF)** gives all 12 in order.
6. An item that truly does not apply can be marked **Not applicable** with a reason (items 1, 4, 8, 9); the pack then carries a signed note in its place.
7. A bill cannot be issued with an incomplete pack unless the Admin types a reason. The bill then carries a "Pack incomplete" tag until the items are added.

## The salary summary (item 4)
Item 4 starts with one **Salary summary** page for each salary month in the pack (two months = two pages). Each page shows:
- **Number of employees paid**
- **Gross wages**
- **Less:** provident fund (employee), ESI (employee), professional tax, advance recoveries, other deductions (only if there are any)
- **Net wages payable**
- **Paid** by bank transfer, UPI and cash (UPI and cash only if used), and the **total paid**
- **Not yet paid / on hold**, with the names in a note

The figures are the month's totals from the same lines as Form I and the slips, so they match. That includes October's hidden PF and the company-paid PT, which appears as a note.
Employer contributions (employer PF, admin charges, employer ESI) are **deliberately left out**: they are not wages, and the client did not ask for them.

## How it is engineered
- **Tables:** `compliance_packs` (one per invoice: months, not-applicable reasons, override reason, complete) and `compliance_files` (uploads: item, month, path).
- **Status rules:** `src/lib/compliance.ts` (`ITEMS` and the rules per item): what each item needs for the pack's months. PT is due for a month only if PT was deducted (or borne by the company) in that month's approved payroll.
- **Data:** `src/lib/complianceServer.ts` gathers employees, payroll lines, attendance, statutory remittances and files for the months.
- **PDFs:** `src/lib/pdf/compliance.ts` `buildPart(part)` builds one item or the whole pack (`salarySummary` / `salarySummarySpec` make item 4's monthly summary pages); `/api/compliance/[id]/doc?part=<item|pack>` serves it (`fmt=xlsx` for Form IV / Form I). Uploads go through `/api/compliance/upload`.
- **Screen:** `src/components/invoices/CompliancePack.tsx`.
- **October 2026 PF** is hidden in the pack only (`PF_HIDDEN_MONTHS`); payroll records are untouched.

## Cases covered
- Several salary months in one pack; months changed after the fact.
- PF exempt (note) or registered (uploads).
- PT deducted from employees, or borne by the company (October 2026). For a month the company bore it, the slip shows **no PT deduction**: earnings, deductions and net pay are exactly the approved payroll (the net is what the bank paid), and one line under the net pay reads "Professional tax ₹175 paid by the company on the employee's behalf". Form I and the payments table show the same net. The PT statement in item 9 still lists that PT per person.
- Pay slips in the pack carry the **employee code**: the client's code where the client numbers our people (as on Form I), otherwise our employee number. A slip approved before the person was numbered takes today's number.
- Proofs with account numbers blacked out before upload; a copy replaced later.
- A bill issued with an incomplete pack, with the reason recorded.

## Not covered
- One view of PT challans across **all** bills and projects: each pack shows its own months. The Payroll → PF / ESI tab lists remittances per project and month.

## Change log
- **6 Dec 2026:** built.
- **11 Dec 2026:** PT statement added to item 9.
- **18 Dec 2026:** **View all (PDF)** on uploaded items (1, 4, 8, 9), so the PT challans and receipts can be seen as one document without downloading the whole pack.
- **18 Dec 2026:** pay slips in the pack show the employee code. Slips for a month where the company bore the PT (October 2026) no longer show it as a deduction with a lower net; they show the payroll's own figures and a one-line note. This applies to the same slips in Payroll, the emailed slip and the payroll register too.
- **18 Dec 2026:** item 4 starts with a salary summary page per month (gross, deductions, net, paid by mode, not yet paid). No employer contributions.
- **18 Dec 2026:** PT papers are no longer uploaded in the pack. They are attached to the payment in Payroll → Statutory (challan, payment receipt; for PF also the ECR) and the pack reads them from there (`statutory_payment_files`, migration `2026-12-statutory-files.sql`). PT files uploaded in packs before this stay where they are.
- **19 Dec 2026:** item 11 includes the notices for unauthorised absence (absconding notices) of each leaver, oldest first, before their full and final settlement.
- **25 Dec 2026:** payment proofs are no longer tied to one bill. `2026-12-payment-proof-shared.sql` gives `compliance_files` a `project_id`, lets `pack_id` be empty for a payment proof, and moves the proofs already uploaded to their project and month. A pack shows its own files plus its project's proofs for the months it covers (`packFiles` in `src/lib/complianceServer.ts`); a new proof is saved on the project and month (`/api/compliance/upload`). A proof now survives a deleted draft bill. Before the migration is run the pack works as before. Found when Bill 1 was cancelled and raised again: its proofs stayed on the cancelled bill. Test: `tests/db/payment-proof-shared.test.mjs` (9).
- **27 Dec 2026:** the HR undertaking can be downloaded filled in (`undertakingSpec`, `undertakingDraft`, `undertakingPdf` in `src/lib/pdf/compliance.ts`; `/api/compliance/[id]/doc?part=undertaking&draft=1`; the button on item 1 in `CompliancePack.tsx`). No database change. The wording is ours, not the client's: one line (wages not below the notified minimum rates) is a declaration the app does not check. No indemnity clause is printed. Test: `tests/payroll/undertaking.test.ts` (17). Not tried in the browser yet.
- **27 Dec 2026:** establishment and client on every paper of the pack (`heads` in `src/lib/pdf/compliance.ts`, so the PDFs and the Excel registers alike). The **establishment** is now the client record's legal name at the project's place (Chromeni Steels Limited, Mundra, Gujarat) and the **client** is the project's name (JSL); before, they were the other way round. The statutory forms (Form IV, Form I, overtime, attendance) keep their own heading "Name of the Owner", which now carries the client (JSL); the cover, the salary summary and the signed notes say "Client" where they said "Principal employer". Packs downloaded earlier show the old way.
- **27 Dec 2026 (later):** the undertaking and the signed notes of the pack (PF exemption, no bonus, "not applicable") are drawn on the company's own letterhead through the same routine every letter uses (`Writer` in `src/lib/pdf/letters.ts`: logo, name, address, GST and Udyam lines, the Date line at the right, the seal and signature block as on the official letters). They had a plain name-and-address header of their own before. The undertaking runs to two pages; its last declaration travels with the place to sign so a signature is never alone on a page. Test: `tests/payroll/undertaking.test.ts` (19).
- **27 Dec 2026 (later still):** item 1 of the pack. With **no file uploaded**, the pack (and "PDF" on item 1) carries the filled-in undertaking, unsigned, with a small note at the foot of its pages saying so. **Any file uploaded for item 1 comes first** and the filled-in copy is then left out: JSL's own format if it has one, or the signed copy of ours. Item 1 still counts as missing until something is uploaded, so the bill's issue gate is unchanged. The standalone "Filled-in copy to sign (PDF)" has no such note, so sign that one. Test: `tests/payroll/undertaking.test.ts` (21).
- **29 Dec 2026:** ESI added as item 9, before Professional Tax (the user's order); Professional Tax is now 10, Bonus 11, Left workmen 12 and the Bonus register 13. See docs/ESI.md.
- **29 Dec 2026 (later):** every register and statement is **monthly, not combined** (the user's decision). A pack covering two salary months prints each of these once per month, each with that month's heading, people and figures: Form IV (employee register), Form I (wages register, with its overtime register), the salary summary, payments table and that month's bank proof, the recoveries register, the attendance register, PF / ESI / PT papers (and the PT and ESI statements, without a combined total page), and left workmen with their settlement letters. Serial numbers on Form IV restart each month, and Form I refers to that month's Form IV. The Excel download has a Form IV and a Form I sheet per month. Still one per bill: the cover, the undertaking, the salary slips (already one per person per month) and the signed notes (PF exemption, no bonus). `monthView` and `perMonth` in `src/lib/pdf/compliance.ts`; test `tests/payroll/compliance-monthly.test.ts` (12).
- **29 Dec 2026 (later still):** the undertaking is now **JSL's own format** (given by their HR), not the app's wording, on the letterhead, their text word for word (grammar included, the user's choice), addressed to the client's establishment, the month filled in, and against each of the twelve enclosures "Not applicable" where it does not apply that month: PF challan and ECR (not covered under the EPF Act), ESI challan and contribution history (when nobody is covered that month), Professional Tax receipt (when none is due), bonus (no bonus paid), and always Labour Welfare Fund, ER-I and leave encashment (the user's decision). Place: Pune; date: the bill's date. Because it certifies salary paid by the 7th and ESI deposited, item 1 says before it is signed when the records do not show either for a month ("Before signing: …"). A signed copy uploaded for item 1 still replaces it. `undertakingSpec` / `undertakingDraft` in `src/lib/pdf/compliance.ts`, `lateSalary` in `factsOf`; test `tests/payroll/undertaking.test.ts` (16).
- **29 Dec 2026 (last):** **one undertaking per bill**, not one per month (the user's decision: two undertakings for one bill made no sense; the registers stay monthly). JSL's "during the month of …" names every salary month of the bill ("the months of October 2026 and November 2026"; a one-month bill reads exactly as JSL wrote it). An enclosure that applies in only some of the months says which ("(October 2026 only)"); one that applies in none is "Not applicable". Test: `tests/payroll/undertaking.test.ts` (18).
- **29 Dec 2026 (fix):** the monthly loans / advances register showed November's advances on October's page: the month's view now keeps only advances given by the month's end and recoveries up to that month. October 2026 shows "Nil"; the three advances (9, 15 and 24 Nov) appear on November's. Test: `tests/payroll/compliance-monthly.test.ts` (14).
- **29 Dec 2026 (loans register):** the loans / advances register is the one register **not** printed a page per month (the user's decision: an empty month's table on a page of its own was a waste). It is one page for the bill: the title once, then each month's heading with its table, or a single line "Nil: no loan or advance outstanding or given in the month"; a long month runs onto the next page. Every other register stays a page per month. `recoveriesTable` / `recoveriesRows`; `table()` can go on from a point on a page already started (`at`).
- **31 Dec 2026:** the registers follow the templates the client sent (one workbook: Form I, Form IV, Form No. 14).
  - **Attendance is now Form No. 14, the muster roll** (Gujarat OSH & Working Conditions Rules, 2025, Rule 29(1)(b)), one page set per month:
    - Header: Establishment / Factory, Month and Year, Employer / Manager, Department / Contractor.
    - Columns as numbered on the template: 1 Sr. No., 2 worker register serial no. / gate pass ID, 3 name, 4 father's / husband's name, 5 date of appointment, 6 occupation, 11 period of work, a column for each calendar date, then the totals.
    - **Column 2** is the gate pass ID. At this client that is the client's own employee code (CIPCO###, the user, 31 Dec 2026), so the code is printed; a gate pass number recorded on the gate pass screen comes first if there is one; the serial in the employee register until a person has a code.
    - **The man-days:** worked (present 1, half day ½); lost to strike, lay-off, lockout (not kept in the app: 0); leave with pay (leave and comp-off); leave without pay (absent 1, the other half of a half day); festival and national holidays; paid weekly holidays (salaried staff only, and not when the run made that person's off days unpaid); total paid.
    - **Total man-days paid** is the payroll's paid days once the month is approved, and the parts add up to it; before that it is the sum of the parts.
    - Remarks: joined or left in the month, and days on site for meals only.
    - Also in the registers' Excel, a "Form 14" sheet per month with the dates written as on the template.
  - **Form I** has no "Employee Code" column any more (the template has none) and is numbered as the template: 1 to 10, the unnumbered Advance Bonus, Leave Wages and Holiday Wages, then 13 to 20. Those three columns and DA are filled from the slip.
  - **Form I, Advance Bonus, October and November 2026:** their bonus is a separate payout, not on the slips, so the column was 0.00 while Form C showed it. It now adds the separate bonus lines for the month's wages (a joining month paid as arrears goes on the line that paid those days), so over a pack the column adds up to Form C. From December the bonus is on the slip and is counted once.
  - Code: `form14Spec`, `form14Meta`, `FORM14`, `attendanceTable` and `form1Spec` in `src/lib/pdf/compliance.ts`; `gatePass` in `gather`; `registersExcel` takes "form14". Tests: `tests/payroll/form14.test.ts` (15). No migration.
  - Not done: strike, lay-off and lockout days are not recorded anywhere; people without a client employee code yet show the register serial in column 2.

- **31 Dec 2026 (order):** the **Bonus Register (Form C & D) is item 12**, above **Left workmen details with full & final copy, now item 13** (the user's order). The cover, the pack screen and the pack PDF follow; nothing else changes.
