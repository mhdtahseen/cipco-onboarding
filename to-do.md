# To-do

Rewritten 2026-12-17 from what is actually built. The earlier, longer version (with the original plans for expenses, documents, roles,
inventory and currency) is in git history before this change.

## Built (short)

| Area | What is in the app |
|---|---|
| New joiners and employees | Site QR page and Admin approval, self-fill and "complete details" links, documents read by AI (Aadhaar, PAN, bank), joining kit, PF Form 11, Gratuity Form F, police verification form with a 1-hour share link, offer and appointment letters, salary tab |
| Attendance | Daily sheet with meals and tea, submit / verify, catch-ups (reopen 1–3 days), marks cleared after the last working day, month view, activity log |
| Exits | Exit checklist, exit letters (relieving, experience, recommendation, F&F, absconding), discipline (warning, show cause, suspension), termination, ex-gratia line |
| Payroll | Holidays (H), leave (L) from 1 Jan 2027, overtime and comp-off; runs from attendance, salary revisions and arrears, advances with proof, PF / ESI / PT, slips, statutory payments, joiners and leavers after the 20th paid in the next run, F&F paid on the day or with the regular payroll |
| Site operations | Sites today, transport with vendor portal, meals, accommodation (monthly and day rooms), site supplies (gas, rentals with their own rental vendors, crane billing), purchases (approval, rejection, JSL portal MRRs, AI bill reading), tool inventory with transfers and QR, mobilisation |
| Safety (PPE) | PPE register per project: give PPE to named people (joining kit by role, exchange of the old one, shoe sizes), how long each item lasted, early / above-norm flags, stock from bills with cost, recounts, cost analysis, requests and orders, recovery in payroll or the F&F, alerts to Admins |
| Money | Expenses (due, spent, deposits, month-end expected), quotations, work orders, invoices, compliance pack per invoice (Form IV, Form I, slips, recoveries, attendance, payment proofs blacked out) |
| Admin | Company page (details, documents, seal and signature), free-form Letters, permissions matrix, practice mode, notifications and push, PDF & scan, dashboard |
| Engineering | `npm test`: database tests on an in-memory Postgres (`tests/db`, each migration run twice) and payroll maths (`tests/payroll`) |

## Needs running or deciding (open from earlier work)

- [ ] Add `GEMINI_CIPCO_KEY` in Vercel (bill reading and "Fill in from documents" need it in production)
- [ ] PF switch-off for the 3 people discussed (decision pending)
- [ ] Form IV "support team": which designations count
- [ ] PTRC number on the Company page
- [x] JSL employee codes: client employee codes (CIPCO016–018 entered; new ones given when the ImportEmployee sheet is exported for JSL), used on Form IV / Form I; migration `2026-12-client-codes.sql` run 2026-12-18
- [ ] Company name on letters: "Chandrika Industrial Projects Company Pvt. Ltd." or without "Pvt. Ltd."; signatory always Md. Taaha or chosen per letter
- [ ] F&F: allow ticking "Final settlement paid" after an exit is closed, or close the exit automatically when the last salary is paid (offered, not decided)
- [x] **Invoice retention optional** (built and pushed 2026-12-22): "Hold back retention (x%)" tick on each bill, off unless ticked; the live draft (bill 1, ₹1,39,650 at 10%) keeps its tick until unticked. Doc: docs/INVOICE_RETENTION.md
- [x] **Retention after an invoice is issued** (built 2026-12-22, migration `2026-12-invoice-retention.sql` run 2026-12-22, pushed 2026-12-22): Admin adds / changes / removes it with a reason; only payable changes (number, GST, total unchanged); history kept
- [x] **Appointment letter dated the day they arrived** (built 2026-12-23, no migration, pushed 2026-12-23): tick on the appointment letter, on by default; unticked or no arrival date = today. Doc: docs/APPOINTMENT_LETTER.md
- [x] **Seven optional appointment-letter clauses** (built 2026-12-23, migration `2026-12-appointment-clauses.sql` run 2026-12-23, pushed 2026-12-23): nature of employment ({{employment_type}}), hours / overtime / holidays, leave, safety & PPE, conduct & 3-day absence, documents, termination & F&F (30 days). Old Termination clause (60 days) still on by default: untick when using the new one
- [x] **The abstract of a bill** (built 2026-12-24, migration `2026-12-abstract.sql` run 2026-12-24, pushed 2026-12-25): built on the invoice (not the work order): measurement rows per line (plate, bar / section, listed weight, pipe, quantity, note; share %, parts, keep for later), the bill's quantities follow them and the draft saves itself, each bill continues the one before (earlier / this bill / to date / balance), abstract PDF in the layout of the approved sample (tags Supported / Short / Over), issue check. Doc: docs/ABSTRACT.md
  - [x] JSL work order: 55 rows entered from the site notebook; old Bill 1 (CIPCO/26-27/001) cancelled by the user; new draft Bill 1 = ₹6,41,477.70 taxable after the client's material list and the equipment packing lists were entered on 2026-12-25 (loading 134.703 MT, trench covers 2.683 MT, pipeline 3,000 ind); 14 matched machines entered the same day: erection 65.281 MT; pipeline then entered by stage (650 m laid × 40%, 500 m root run × 20%, 150 m final weld × 30% = 3,240 ind); draft = ₹13,00,047.20 taxable; issued by the user on 2026-12-25 as the second invoice of the year, ₹13,00,047.20 taxable
  - [ ] Erection line: 10 aligned machines still without a weight (uncoiler motor, 2 telescopic plates, welder unit, No.2 pinch roll, exhaust blower, 2 connecting tables, circulation tanks, No.2 hyd pump); claimed at 100% though not commissioned (user's call); cleaning & drying parts 1 to 4 assigned to degreasing / brushing 1 / brushing 2 / dryer in order. Also: agree the pipeline stage shares (40 / 20 / 30, 10% on testing) with Chromeni; 3 trench cover readings (330 × 150 plate, 24 bars, angle 4.012 kg/m; the client's list has no 40 × 40 angle); bill period and due date on the draft
  - [x] Abstract PDF: every text column wraps inside its cell (long references no longer overflow), wider reference column, result box kept with its notes, "continued" heading when a sheet runs onto another page (pushed 2026-12-25)
  - [x] The invoice always follows its abstract (built and pushed 2026-12-25): a measured line's quantity is not typed, a save reads the measurements fresh, and a draft found behind its abstract is updated when opened. Found when a page opened earlier saved old quantities over the draft; the live draft was put right (₹13,00,047.20 taxable)
  - [ ] **Abstract from Progress** (user's direction 2026-12-24): the work reported in the daily progress report becomes the source of the abstract rows
  - [ ] Abstract later: evidence files per line (photos, protocols, packing lists), entry by the Site Engineer with approval, reading a notebook page with Gemini, listing in the compliance pack
- [x] **Payment proofs shared across bills** (built 2026-12-25, migration `2026-12-payment-proof-shared.sql` run 2026-12-25, pushed 2026-12-25): a proof belongs to the project and salary month, so every bill covering the month uses it; the two proofs on the cancelled Bill 1 move to the new bill when the migration runs. Doc: docs/COMPLIANCE_PACK.md
- [x] **HR undertaking filled in, to sign** (built and pushed 2026-12-27, no migration): compliance pack item 1 has "Filled-in copy to sign (PDF)": client, establishment, work order, bill and salary months, then declarations read from the records (people, wages payable and paid per month, PF, ESI, PT with challans, bonus, leavers). It states an unpaid wage or unremitted contribution as such; never stamped; print, sign, upload. Wording is ours, no indemnity clause. `tests/payroll/undertaking.test.ts`; docs/COMPLIANCE_PACK.md. Not tried in the browser yet.
  - [ ] Open: the minimum-wage line is a declaration the app does not check; JSL's own undertaking format, if any, not seen
- [x] **Establishment and client on the compliance pack** (built and pushed 2026-12-27): on every paper (PDF and Excel) the establishment is the client record's legal name at the project's place and the client is the project's name; before, the other way round. Statutory forms keep "Name of the Owner" as the heading. Applies to every project.
- [x] **Letterhead on the pack's own letters** (built and pushed 2026-12-27, no migration): the filled-in undertaking and the signed notes (PF exemption, no bonus, not applicable) are on the company letterhead every letter uses, with the same Date line and seal / signature block, instead of a plain header of their own. Salary slips and the PT statement keep their own formats (offered, not changed).
- [x] **Abstract folds** (built and pushed 2026-12-27): the Abstract section folds from its heading (remembered in the browser) and each line folds to its summary; Open all / Fold all. Screen only. Not tried in the browser yet.
- [x] **Pack item 1 carries the filled-in undertaking** (built and pushed 2026-12-27, no migration): with nothing uploaded the pack includes the filled-in undertaking, unsigned, with a small "unsigned" note at the foot; any upload for item 1 (JSL's own format, or our signed copy) comes first and replaces it. Item 1 still counts as missing until uploaded, so the issue gate is unchanged. Not tried in the browser yet.
- [x] **Quotation pricing** (built 2026-12-28, migration `2026-12-quotation-pricing.sql` run 2026-12-28, pushed 2026-12-28): each line is fixed quantity, unit rate with the quantity advised by the client ("At actuals", not in the total, a note under the table) or lump sum; what each line includes / excludes, printed under it and saved to the library under the line; "Supplied by the client, at our cost" list (gas, canteen) with settlement paid directly / deducted from RA bills / either; headings "Client's scope" and "CIPCO's scope"; corrected default terms (GST, TDS, payable within 15 days); thousands separators, ref and Page x of y on every page; Word follows. docs/QUOTATION_PRICING.md. Not tried in the browser yet.
  - [x] MAN draft quotation (24 Dec) filled on live 2026-12-28 with the agreed lines, includes / excludes and supply lists; still a draft, to be checked and issued
  - [x] Compressed air: a power point for our compressor added to the client's scope (user's choice)
- [x] **Quotation numbers by financial year** (built 2026-12-28, migration `2026-12-quotation-ref-fy.sql` run 2026-12-28, pushed 2026-12-28): CIPCO/OPS/QTN/<FY>/<month of the quotation's date>/<nnn>, running April to March, restarting at 001 each April. The unsent 0106 became CIPCO/OPS/QTN/26-27/12/112 with "most competitive offer"; next is 113. New quotations open with "most competitive offer". docs/QUOTATION_NUMBERS.md.
- [x] **Abstract sub-sections** (built 2026-12-28, migration `2026-12-abstract-sections.sql` run 2026-12-28, pushed 2026-12-28): a line's measurement rows can be grouped under named sub-sections, each with a heading and sub-total on its sheet and a grey row of its own on page 1; the invoice keeps one line. docs/ABSTRACT.md. Editor not tried in the browser yet.
- [x] **Bill 1 issued as Rev. 4** (2026-12-29, by the user): pipeline 2.30 at 700 ind as certified by the engineer in charge; welding machine 4,000 kg. Issued at erection 45.518 MT, taxable 6,86,548.70, total 8,10,127, because the invoice screen rounded 45.5185 down (fixed and pushed 2026-12-29: `sumQty`, whole-unit sums rounded half up as the database does).
- [ ] **Bill 1 reopened as Rev. 5 (2026-12-29), a draft**: erection corrected to 45.519 MT; every line billed = measured; taxable 6,86,558.20, total 8,10,139. Rev. 4 (not sent) kept in the history. To do: check and issue.
- [x] **Bill 1 issued as Rev. 3** (2026-12-28, by the user): loading split into Equipment (89.237 MT) and Piping (22.166 MT); pipeline 2.30 cut to 2,700 ind; taxable 9,96,388.20, total 11,75,738.
  - [ ] For Bill 2: the rows kept back on the abstract: the client's steel (9 rows, 25.5 MT), all the pipeline stage rows (laying 650 m, root run 500 m, final welding 150 m = 3,240 ind, since Rev. 4); the other 50% of erection needs new rows; do not weigh the nine unweighed aligned machines
- [x] **Earlier revisions of an invoice kept whole** (built 2026-12-28, migration `2026-12-invoice-revisions.sql` run 2026-12-28, pushed 2026-12-28): each reopening keeps the invoice, its lines and the abstract's rows; "View invoice" and "abstract" beside each revision in the history. Bill 1's three earlier revisions rebuilt and written on live (checked against the recorded line quantities). docs/INVOICE_REOPEN.md. Links not tried in the browser yet.
- [x] **ESI** (built 2026-12-29, pushed 2026-12-29, no migration): the employer's 3.25% for everyone covered (monthly pay of ₹21,000 or less: the user's choice over JSL's "under ₹42,000"), worked out for October and November 2026 without editing their payrolls; ESI contribution statement (PDF, and Excel with an ESIC-portal upload sheet) in Payroll → Statutory; an ESI payment takes challan, contribution statement and receipt; compliance pack item 9 (before Professional Tax; PT 10, Bonus 11, Left 12, Bonus register 13). docs/ESI.md. Not tried in the browser yet.
- [x] **ESI under the Code-wages rule** (pushed 2026-12-29, no migration; the user's decision): wages = the higher of basic and half of total pay; covered at ₹21,000 or less (salaried on basic ₹15,000 up to ₹42,000; daily wage up to ₹21,000 a month); 4% on those wages (`ESI_BASE`, one switch to "gross"); the company bears the employee's 0.75% for everyone. Oct/Nov worked out again from the approved payrolls without editing them. The salary calculator (offers, CTC / in-hand) left on the old test on purpose.
- [x] **ESI on full pay** (built 2026-12-30, no migration; the user's decision after reading the consultant's ESIC filings): cover stays on the Code-wages test, the 4% is on the month's full pay (`ESI_BASE = "gross"`); employee's 0.75% rounded up per person, employer's 3.25% rounded once on the month's total; October's salaried pay taken without its PF, as in the pack. Matches the October filing exactly (₹4,062); November ₹10,193 for the people on the payroll. December estimate about ₹12,853 before 30–31 Dec are marked. From December the employee's 0.75% is deducted from pay (`ESI_DEDUCT_FROM`); October and November stay fully on the company (user's decision, 30 Dec 2026).
- [x] **Compliance pack monthly, not combined** (pushed 2026-12-29, no migration; the user's decision): Form IV, Form I (with overtime), salary payments with the bank proof, recoveries, attendance, PF / ESI / PT papers and statements, and left workmen each printed once per salary month; Excel has a Form IV and a Form I sheet per month. Cover, undertaking, slips and signed notes stay one per bill. Not tried on a real pack in the browser yet.
- [x] **Undertaking in JSL's format, one per bill** (pushed 2026-12-29, no migration): JSL's wording word for word on the letterhead, naming all the bill's salary months; enclosures marked not applicable (PF exempt; ESI / PT where not due, or "(month) only"; Labour Welfare Fund, ER-I, leave encashment always; no bonus); item 1 warns before signing when salary was not paid by the 7th or ESI is not recorded as paid.
- [x] **Loans / advances register on one page** (pushed 2026-12-29): the title once, a heading per month with its table or a "Nil" line; fixes November's advances showing under October. The other registers stay a page per month.
- [x] **Pay into a head-office employee's account** (pushed 2026-12-29, no migration): Payroll → Pay "pay into another person's account" lists everyone onboarded (this project, head office, other projects); the Pay screen finds the receiving account wherever that person works; the payment stays under the employee's own name. Not tried in the browser yet.
- [x] **F&F: notice waived** (pushed 2026-12-29, no migration): "+ Notice waived" on the settlement letter adds a ₹0 line (salary in lieu of the one month's notice not served, ₹ one month: not recovered; waived by management as an exception, optional reason) and a sentence before the closing paragraph; nothing goes into the payroll (docs/FNF_NOTICE_WAIVED.md).
  - [ ] Open: issue the two pending F&F letters with the line, after the December payroll is approved
  - [x] October (₹4,062) and November (₹11,082) 2026 paid on 30 Dec 2026 and recorded on JSL with their challans (Bill 1's pack item 9)
  - [ ] Attach the ESIC contribution history (summary) for October and November as the contribution statement if JSL wants it (November's after the ₹22,236 is explained)
  - [ ] Ask the labour consultant who the ₹22,236 of wages (₹167 employee's share) on November's filing is: the printed rows add to ₹2,54,745 against ₹2,76,981. Are the workers registered under our own ESIC code?
- [x] **Statutory bonus** (pushed 2026-12-30, migration `2026-12-bonus.sql` run 2026-12-30; docs/BONUS.md): Payroll → Statutory → Statutory bonus works out 8.33% of basic (no cap) for everyone with 30 paid days in the April–March year, every month they were paid in; lines added, paid outside payroll, payment recorded with UTR and proof; payment statement (follows the pay-to account link) and Form C (PDF / Excel); compliance pack items 11 and 13 made from them. October + November: 10 people, ₹18,444.
  - [x] **Bonus with the salary from December 2026** (built 2026-12-30, no migration; the user's decision): an earning on the slip for each wage month once the person has 30 paid days, on top of pay; catch-up on a later slip; in the ESI wages of a covered person; Form C, Form I and the pack read it from the payroll line; the card proposes only October and November. Draft December: ₹5,607 for 11 people. Not tried in the browser yet.
  - [x] Fix (2026-12-31): a basic of exactly ₹21,000 was wrongly left out of the bonus in a part month (rupee rounding); one person's December bonus was affected
  - [ ] Open: pay the Oct–Nov bonus (₹18,444, 10 people; the lines are added) by separate transfer and record it with the proofs
- [x] **Form No. 14 muster roll and Form I as the client's templates** (built 2026-12-31, no migration; docs/COMPLIANCE_PACK.md): the pack's attendance register is Form No. 14 (Gujarat OSH rules): a mark a date, man-days worked / lost / holidays / paid weekly offs / paid, column 2 the gate pass ID = the client's employee code (else the register serial); a Form 14 sheet in the registers' Excel; Form I without the employee code column, numbered as the template. Form I's Advance Bonus also shows October and November's separate bonus payout, so it agrees with Form C. Not tried in the browser yet.
- [x] **Compliance pack order** (2026-12-31, no migration; docs/COMPLIANCE_PACK.md): the Bonus Register (Form C & D) is item 12, above Left workmen details with full & final copy (now item 13), on the cover, the pack screen and the pack PDF.
- [x] **Redact on the bonus payment proof** (2026-12-31, no migration; docs/BONUS.md): Payroll → Statutory → Statutory bonus opens a proof in Redact before upload, and a proof already uploaded has Redact beside it (Save & replace puts the redacted copy on every line that carried the file). Not tried in the browser yet.
  - [ ] Give the people without a JSL employee code their code (Form 14 column 2 shows the register serial until then); add 25 Dec as a holiday if the site observed it; mark 31 Dec
- [x] **Contract labour pay format (JSL's table)** (built 2026-12-30, no migration; the user's decision: same gross, uncapped; docs/PAY_STRUCTURE.md): a tick on the salary shows the gross as Basic, DA (VDA ₹72.50 a day), advance bonus 8.33%, leave wages 5% and holiday wages, with gratuity in the CTC; Basic + DA = gross ÷ 1.15894; the slip, Form I and the letter annexure follow; the bonus is inside the gross for these people; ESI only when Basic + DA is ₹21,000 or less. Nobody is switched yet. Not tried in the browser yet.
  - [ ] Before switching anyone: consultant to confirm the Gujarat rates and zone, PF registration (over 20 people), ESI to the end of the contribution period, Gujarat or Maharashtra PT; signed revised letters (or a higher gross) for existing staff; a workmen's compensation policy for people leaving ESI
  - [ ] Then: salary revisions from the chosen date (same gross), one person below the floor to ₹16,106; fill the 8 blank skill categories
  - [ ] Later: minimum-wage table by skill and zone with the half-yearly revisions
  - [ ] Not built: Form D (annual return), a bonus line inside CTC (needs signed revision letters), an appointment-letter clause for CTC including bonus
- [x] **Bill 1 reopened (2026-12-27)** (issued again since, as Rev. 1 and Rev. 2): erection at 50% on the full packing list (89.237 MT gross), welding machine added to loading; taxable about 11.06 lakh. To do: check the abstract preview, issue again as revision 1, send the new copies. Do not enter weights on the nine unweighed aligned machines (the container rows already cover the list). The other 50% must be entered as new rows on a later bill.
- [x] **Reopen an issued invoice** (built 2026-12-25, migration `2026-12-invoice-reopen.sql` run 2026-12-25, pushed 2026-12-25): back to a draft with the same number, corrected and issued again as revision 1, 2…; every reopening kept; refused with a receipt or a later bill; a reopened invoice is cancelled, never deleted. Doc: docs/INVOICE_REOPEN.md
  - [ ] Ask the CA: reopening is for before the GST return is filed and the client has booked the invoice; after that a credit / debit note
- [x] **Quotations: revise or rework** (built 2026-12-25, migration `2026-12-quotation-revise.sql` run 2026-12-25, pushed 2026-12-25): Revise keeps the number and issues "Rev. n" (the issued version kept, can be put back); Rework starts a new quotation that prints which one it supersedes; a numbered quotation cannot be deleted. Doc: docs/QUOTATION_REVISE.md
  - [x] Open an earlier revision as a PDF: "View that version" on each row of the quotation's revision history (built and pushed 2026-12-25, no migration)
- [ ] **Invoices without a work order** ("direct invoice" for one-off jobs like VK Engineering; 101 / 102 made in Excel): option A (dummy work order per PO) or B (build direct invoices), and how to number 101 / 102; asked 2026-12-22, not decided

## Suggested next: compliance (highest risk)

- [ ] **Statutory bonus**: the compliance pack says "No bonus is paid" (items 11 and 13). With 20+ people earning ₹21,000 or less, the Payment of Bonus Act very likely applies (at least 8.33% of wages a year, Form C and D registers). Confirm with the compliance consultant first; then the bonus calculation, payment and registers
- [x] **Overtime and comp-off**: built 2026-12-17, migrations `2026-12-overtime.sql` and `2026-12-compoff.sql` run, pushed (fe5c269). Payroll → Overtime: settings (Admin), holiday worked paid 2× in total, weekly off worked decided by the Admin (OT or comp-off from 1 Jan 2027, used within 30 days, before leave), extended hours declared by a Site Engineer / Admin and approved by an Admin, overtime on the slip, in Form I and an overtime register
- [x] **Leave and paid holidays**: built 2026-12-17, migrations `2026-12-holidays.sql`, `2026-12-leave.sql`, `2026-12-leave-start.sql` run, pushed (143f5a9, 056187a, 54c9ee7). Holidays (H) set by the Admin and paid; leave (L) from 1 Jan 2027 for salaried staff, 1.5 a month, used automatically, frozen with payroll, 30-day carry forward, unused leave paid in the F&F; Leave tab per employee
- [ ] **Gratuity in the F&F**: worked out once someone reaches eligibility (5 years, or 4 years 240 days; check the new codes for fixed-term staff)
- [ ] **Contract labour (CLRA) records** for the principal employer: labour licence per project with its worker limit and expiry, register of workmen, employment cards, muster roll in the prescribed form (check which formats JSL accepts versus the compliance pack)

## Suggested next: site operations

- [ ] **Expiry tracking per person**: gate pass, police verification, medical fitness (Form 32 / 33), welder / height-work / crane operator certificates, with reminders before they lapse
- [x] **Gate passes** (New joiners → Gate passes; office overview on Employees): built 2026-12-18, migration `2026-12-gate-pass.sql` run 2026-12-19, pushed 2026-12-19. The Supervisor runs each person's cycle from the phone: temporary pass (form photo, HOD, EHS, safety induction date, valid till with a countdown and reminders), documents for the client's file, medical fit / unfit and date, joining kit and ImportEmployee sheet (downloads recorded), file submitted, gate pass photo = complete. "Ask the office" and an unfit result notify Admin and Operations. The sheet now fills ESIC number, medical pass and safety pass. See `docs/GATE_PASS.md`
- [x] **ESIC number from the e-Pehchan card**: built 2026-12-18, pushed 2026-12-19. Read with Gemini when the card is uploaded (Documents, or the gate pass screen) and saved only when name, date of birth and 10 digits check out; Admin button on Employees → Export for the cards already uploaded. See `docs/ESIC_CARD_READING.md`
- [x] **On-call people and visits** (employee page → Details → Employment): built 2026-12-20, migration `2026-12-on-call.sql` run 2026-12-20, pushed 2026-12-21. Regular or On-call; an on-call person stays onboarded and is on the attendance and in the payroll only for their visits (arrival, working days, leaving the site); no 20th rule, weekly offs and holidays unpaid, no leave; "Pay now" at the end of a visit, kept on the visit and deducted by the payroll. See `docs/ON_CALL.md`
- [ ] On-call, still to do: not yet tried in a browser; the month view shows the days between two visits as open (marking is refused); no revision arrears for on-call people
- [ ] Gate passes, still to do: the bulk ESIC reading ran on 2026-12-19 (11 of the 13 uploaded cards saved; two to check by hand, five people have no card uploaded); mark the current staff who already hold a gate pass ("Already have a gate pass"); enter the 5 safety induction dates sent on 18 Dec once confirmed; not yet tried in a browser on a phone
- [ ] Gate passes, later: read the medical date and result from Form 32 with Gemini; flag attendance marked for someone whose temporary pass has run out; renewal reminders if the long-term pass, medical or safety induction expire (not confirmed yet); the other ImportEmployee columns (shift, OT flag, category, WC number and validity) once their values are decided
- [x] **PPE register** (PPE page): built 2026-12-18, migration `2026-12-ppe.sql` run, pushed (1300468, d60ab46, cf36836). Built on the Inventory register; Admin chooses who hands out per project (storekeepers by name, Site Engineers, Supervisors); amounts hidden from site roles; phone layouts for Stock, Cost and Settings
- [ ] **Safety (HSE), the rest**: toolbox talks, safety induction records, incident and near-miss log with photos, equipment inspections, monthly safety report
- [x] **Daily progress report** (Progress page, replaced Sites today): built 2026-12-18, migration `2026-12-progress.sql` run. Site Engineer fills (work-order lines by quantity / % today / text, extra work not billed, hold-ups, 1–5 photos compressed on the phone, tomorrow's plan), office reviews or sends back, reminders 5:30 / 6:30, late after 7:00 pm, WhatsApp share, weekly summary

## PPE: to do and to watch

- [ ] **Monday 21 Dec 2026**: the PPE page opens to Site Engineers and Supervisors by itself (nav `siteFrom`); until then only Admin, Operations and Viewer (storekeepers with a site login wait too)
- [ ] Set up JSL: PPE → Settings (who hands out), Stock → add the PPE lines from the bills already recorded (helmets, shoes, gloves, earplugs, apron, masks), opening stock for anything else on site
- [ ] Not yet tried in a browser on a phone (Give PPE, Stock cards, recount, requests)
- [ ] Amounts are hidden from site roles on the screens only; the cost per unit still reaches their browser. Block it in the database if needed
- [ ] Only "Safety harness single" is PPE-tracked; add the double-hook harness (and any other PPE item) to the catalogue if used
- [ ] Later: a weekly misuse digest to Admins (today: an alert at each early reissue, above-norm month and low stock); a head-office PPE store sending to sites (transfers already exist)

## Hired machines (docs/HIRED_MACHINES.md)

- [x] **Rental vendors are their own type** (2026-12-18, migration `2026-12-rental-vendors.sql` run, pushed 1e62edf): machine screens list only machine vendors, rented items only rental vendors, bills both; type set per vendor in Bills & payments → Machine and rental vendors. Keshar Enterprise is a rental vendor, Patel Cranes a machine vendor
- [ ] Not yet tried in a browser: Keshar gone from the machine pickers, present on Rented items; a rental bill still records

- [x] **Hires, documents, monthly hire, diesel, operators**: built 2026-12-18. Migrations `2026-12-machines-hire.sql`, `-monthly`, `-diesel`, `-operators` run on live 2026-12-18. Inside / outside vendor per project; RC, insurance, Form 10, PUC, licence, Aadhaar with warning on Start + Admin told + Admin "allow without"; swaps of machine / operator; monthly terms (all optional) checked against bills; hour meter; diesel bought at a pump (ferrying, approval → Expenses, stock in cans, L/h); operator salary / room / food (own attendance block, meals billed to the food vendor, never on payroll); cost per working hour and break-even
- [ ] **Vendor self-entry page**: the vendor enters machine and operator details and uploads the papers, we approve (reuse the transport vendor portal link + PIN)
- [ ] Operator meals in the Forecast; operator tea per person (tea is per round today)
- [ ] Not yet tried in a browser on a phone (Hires, Diesel, Start with warning / meter photo, Attendance operators block)

## Progress report: later (to judge competence, not only discipline)

What it shows today: whether the report comes in on time and whether the site is active. To judge whether the team and the Site Engineer are performing:

- [x] **Photo proof** (built 2026-12-18, migration `2026-12-progress-geo.sql` run): camera only; position and time stamped on the picture and saved; site pin per project (Admin / Operations, map, "I'm at the site" or a Google Maps link); flagged if not taken that day, more than 500 m from the pin, or no location
- [ ] **Plan against actual**: the next day's report shows yesterday's "tomorrow's plan" and asks done / partly / not done with a reason
- [ ] **Targets and productivity**: weekly target per work-order item; output per person-day; make quantity in the item's unit the default (% and free text cannot be added up)
- [ ] **Reported against certified**: per item, the total reported versus what the client certified on the bills (over-reporting or rejected work)
- [ ] **People per line**: how many of the day's crew were on each work line (idle labour shows)
- [x] **Hold-up responsibility** (built 2026-12-22, migration `2026-12-progress-side.sql` run 2026-12-22, pushed 2026-12-22): client's side / ours / neither (weather) on each hold-up, pre-filled from the kind (material is client-supplied; Other must be chosen), the office changes it with a reason the Site Engineer sees and is told about, week totals per side. Doc: docs/PROGRESS_REPORT.md
- [ ] **Quality and safety**: rework, client rejections, inspections, incidents, toolbox talks (with the PPE / HSE work)
- [ ] **Review with a judgement**: a weekly rating (good / needs attention) and comment, building a track record for appraisals; monthly summary
- [x] **"Add and add another"** on work lines and hold-ups (built and pushed 2026-12-22): keeps the kind of work, quantity way and area / drawing
- [ ] Later ideas: fill a bill's quantities from progress, a client link to acknowledge reports
- [x] **"Tracking from" date per project** (built 2026-12-22, migration `2026-12-progress-from.sql` run 2026-12-22, pushed 2026-12-22): days before it "Not tracked" (not missing, no reminders); no date = not tracked; set on Progress → Day; all active projects from Mon 21 Dec 2026

Risks to keep in mind:
- [ ] Not yet tried in a browser on a phone (pages, camera, compression on a real photo)
- [ ] Operations (Edit) can also fill reports, not only review; restrict if wanted
- [ ] Reminders reach the Site Engineer only if he is assigned to the project in Users
- [ ] One report per project per day: two Site Engineers or two shifts on one project share it
- [ ] **Petty cash at site**: cash handed to supervisors, their spending against it, balance per person

## Engineering

- [x] Database and payroll tests saved in the repo (`npm test`, 2026-12-17)
- [ ] Rewrite the lost termination test (`2026-12-termination.sql`) and add tests for payroll approve / reopen and advances
- [ ] Run `npm test` before every migration is run on live
- [ ] Backups: confirm the Supabase plan's backups, try one restore, and keep a monthly export of payroll and attendance
- [ ] Rate limiting on the public routes (self-fill upload, join page, share links, vendor portal)
- [ ] Larger files (drawings, big scans): direct-to-storage upload instead of the 5 MB limit
- [ ] Two-step sign-in for Admins
- [ ] Keep this file current when something is built

## On hold (by decision)

- [ ] Letter templates on the Letters page: mobile / laptop authorization, offboarding notification, with a people table from Employees; 10 questions open. Other types seen: holiday / night work permission, new-joiner gate pass request, material / tool gate pass, document cover letter, monthly HR undertaking, manpower deployment
- [ ] Add users from the app, with per-module read / write permissions
- [ ] Water jars: 25 L jars per room, tally the shop's bill
- [ ] Head-office staff payroll (off-site Operations / C-Suite)
- [ ] Android app (Capacitor)
- [ ] UX improvements: idempotency keys, undo, optimistic saves, skeletons, global search first
- [ ] Currency per project (foreign projects; four decisions open)

## Ideas carried over (not started)

- [ ] Recurring expenses (rent, per-head food) with a "due this month" confirm
- [ ] Budget per project and category; quoted value versus actual cost; all-projects cost summary
- [ ] Quotation revisions (same number + "R1"); WhatsApp / mail message for sending a quotation
- [ ] Search across all projects' documents; record search beyond the page jump
- [ ] Inventory: kits (e.g. welding set), consumable reorder levels, inspection / calibration dates, photos at handover
- [ ] Breadcrumbs with real names; count badges in the menu
- [ ] WhatsApp / SMS fallback for people whose phones cannot receive push
