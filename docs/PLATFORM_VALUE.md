# CIPCO Digital Platform: Features, Value and USPs

As of 29 Nov 2026 (first written 12 Nov 2026). Covers www.cipcogroup.com and ops.cipcogroup.com.

## Summary

If a mid-size Indian agency were hired today to build CIPCO's two digital products, they would be worth about **₹1.0–1.3 crore and take 13–16 months**. The operations app is about 96% of that value.

- **www.cipcogroup.com** is the company website: about 21 pages that present CIPCO's forging-press, steel-plant and turnkey erection work to clients. Building it professionally would cost **₹3–6 lakh** (with copy and photography) and take **8–10 weeks**.
- **ops.cipcogroup.com** is the operations app that runs the company day to day: people, attendance, payroll, meals, transport, site supplies, rentals, purchases, inventory, quotations, invoices, expenses, a management dashboard, and a portal for transport vendors. Building it professionally would cost **₹99 lakh – ₹1.26 crore** over **13–16 months**. Once the usual change requests and the first year of maintenance are added, that becomes **about ₹1.4–2.1 crore**.

In the 17 days since the first version of this document, the app gained 39 releases and its estimated value rose by about **₹35–42 lakh**, from ₹64–84 lakh to ₹99–126 lakh.

The ops app today is a working system, not a prototype:

| Measure | 12 Nov 2026 | 29 Nov 2026 |
| --- | --- | --- |
| Screens | 37 | 42 |
| Server routes | 42 | 63 |
| Components | 82 | 106 |
| Database migrations | 55 (about 5,700 lines of SQL) | 81 (about 8,700 lines of SQL) |
| App code | about 16,000 lines of TypeScript | about 23,800 lines of TypeScript |
| Generated document formats | 13 | 16 (15 PDF, 1 Word) |
| Roles | 6 | 6: Admin, Operations, Site Engineer, Supervisor, Attendance, Viewer (security enforced inside the database), plus PIN access for transport vendors and a practice mode for trainees |

All values are estimates at Indian agency rates, not quotes. The method is set out in the last section.

## What's new since 12 Nov 2026

| Area | What was added | Added value (₹ lakh) |
| --- | --- | --- |
| Dashboard | Admin home page: today's numbers, a needs-attention list by urgency, each site today, attendance and spending charts, what is owed, hiring pipeline, filing dates | 3.0 – 3.75 |
| Purchases and vendor credit | Purchase vendors with credit terms, "Paid now" or "To pay" bills, vendor statements, lump-sum payments that clear the oldest bills first, "Got the bill" for entries made without one, full JSL MRR history | 3.0 – 3.75 |
| Rented equipment | Deliveries, repeat deliveries, returns per vendor, rent to date, four billing cycles, quotations, bills compared item by item, JSL portal entries | 3.75 – 4.5 |
| Transport vendor portal | A personal link and PIN for each transport vendor, in English, Hindi and Gujarati; vendors log their own trips for approval; their activity is tracked like staff | 3.0 – 4.5 |
| PDF & scan | An on-device PDF toolkit (merge, crop, sign, black out, passport photos, size limits) and a scanner on every upload (Aadhaar front and back, locked e-Aadhaar, HEIC photos) | 3.75 – 4.5 |
| Bills hub and in-app viewer | Every bill and receipt in one place with filters, duplicate checks and one-click PDF or ZIP bundles; files open inside the app on any device | 2.25 – 3.0 |
| Payroll | Salary revisions with a full timeline, revision arrears for approved months, an expected-salary forecast, proof of payment on advances and statutory payments | 2.25 – 3.0 |
| Money | Deposits held, and "Expected for the month" (everything to pay this month, including gas and crane hours projected to the month end) | 1.5 |
| People | 15,102 police stations with State → District → Station pickers, an ESIC details PDF, head-office staff | 1.5 |
| Administration | Company page (details, documents, seal and signature used on every PDF), practice mode, landing page per role, menu search | 1.5 |
| Smaller additions | Crane bills by stretches of work (never billed twice), JSL bills sent automatically each morning, employee-transport vehicles, part-month rent, quotations in Word, invoice seal on or off | 2.25 – 3.0 |
| More discovery, design, testing and management for the larger scope | | 7.5 |
| **Total added** | | **about 35 – 42** |

## The website: www.cipcogroup.com

The website is CIPCO's public face for heavy-engineering clients. It has a custom design built around tonnage, specifications and real project references, not a generic template. It has not been re-reviewed since 12 Nov 2026.

### Pages

| Page | What it contains |
| --- | --- |
| Home | A hero section; four animated stat counters; an interactive capacity scale; 3 selected projects; 7 service blocks; an About teaser; client logos; the enquiry form |
| Projects | A portfolio of 11 projects with filter tabs (Forging presses, Steel and rolling mills, Manufacturing, Overseas), a cards/list toggle and an 11-photo "On site" gallery |
| Project pages (11) | A spec sheet (client, location, sector, tonnage, equipment table), photos, WhatsApp and email calls to action, and previous/next navigation |
| Services | Six service cards |
| Service pages (6) | Scope of work, "Where we have done it" project links, related services, and quote and call buttons |
| About | The company story in five chapters, a 4-step process (Design, Manufacture, Erect, Commission), shop equipment, leadership, people and plant (203 staff, 24,000 sq ft, 1,000 kVA), and a 9-question FAQ |

### Features

- **Interactive capacity scale:** a log-scale chart from 200 T to 16,000 T, with markers for actual installations.
- **A filterable portfolio:** filter tabs and a cards/list toggle.
- **An enquiry form:** name, company, email, phone/WhatsApp, equipment type, capacity, site location and requirements.
- **Direct contact:** WhatsApp click-to-chat with a pre-filled message, phone links and pre-subjected email links.
- **Company profile PDF:** a download linked from every page.
- **SEO:** a descriptive title on every page, written around service and location (for example, "Forging Press Re-conditioning and Erection in Pune").
- **Accessibility:** a skip-to-content link.

### Unique aspects

- It speaks the client's language of tonnage, pitch, module, ISI/ASME/DIN/JIS standards and equipment tables. That gives it credibility with plant engineers and buyers.
- Every project is evidence: a named client (Bharat Forge, L&T, ThyssenKrupp, FAW China and others), a location and tonnage figures.
- Each service links to the projects that prove it, and each project links to its services.
- Its call to action is a qualified enquiry. The form captures equipment type, capacity and site, so CIPCO can quote straight away.

**Open items on the site:** three leadership roles are marked "coming soon". Some capacity figures differ between the FAQ and the project cards (Bharat Forge, FAW). Nine client logos are shown as plain text.

## The operations app: ops.cipcogroup.com

The ops app covers 15 modules that run CIPCO's sites end to end. It runs from the first job application to the final exit settlement, and from a gas cylinder at the gate to the vendor's invoice and its payment.

### 1. Dashboard (new)

- **The day at a glance:** headline numbers, and a needs-attention list sorted by urgency.
- **Each site today:** attendance, meals and what is still open, with a site picker that filters the whole page.
- **Trends:** attendance over 30 days, spending over 6 months and by category, and what is owed by kind with the largest payees.
- **People and compliance:** headcount by site, the hiring pipeline, missing documents, filing dates and company documents about to expire.
- **Status:** payroll, JSL portal and app use. Charts work in light and dark mode and have a table view.
- **Landing page per role:** everyone else goes straight to the page their role starts on.

### 2. People: onboarding, employees and offboarding

- **Applications by link:** a candidate fills in their own form from a tokenised link, with documents scanned, cleaned up and compressed on the phone. The link's instructions are in 11 languages.
- **Police verification:** State → District → Police station pickers covering 15,102 stations, on the self-fill and employee forms.
- **Candidate review:** review, notes and onboarding into an employee record with an employee number that, once given, can't be changed.
- **Employee file:** documents, letters, bank details, a Salary tab with every revision, and mail templates for standard communications.
- **ESIC details PDF:** one PDF for the person who makes ESIC cards, with copyable details, the passport photo (downloadable through a private 7-day link), Aadhaar, PAN and bank proof.
- **Head-office staff:** people based at the head office are linked to projects with role, dates and gate pass, without a site posting.
- **Offboarding:** exit types (resigned, contract end, terminated, absconded) and a 7-point exit checklist, including ESIC and EPFO removal, return of company items and login disabling.
  - Pay is held by default on exit. Only an Admin can forfeit it, and only with a recorded reason.
- **Exit letters:** relieving, experience, recommendation, full and final settlement, and absconding notices, issued only by Admin and Operations under set rules.
- **Offboarded tab:** past employees with their documents, signed share links and one-click rehire.

### 3. Attendance

- **Daily marking:** a sheet per project and day, marked by Supervisors and Site Engineers, with a card view on phones and tablets.
- **Proof of where and when:** each entry records its location and time.
- **Day close and verification:** a day is closed and verified, with "verified though incomplete" flagged.
- **Admin day grants:** an Admin can reopen one past day for one person for 1, 3, 6, 12 or 24 hours. It expires automatically.
- **Nudges:** reminders to the Supervisor or Site Engineer by phone notification when a day hasn't been marked.

### 4. Payroll

- **Monthly pay:** worked out from attendance, with advances and deductions.
- **Salary revisions:** appraisal, promotion, correction or revision, each with a date and (where needed) a reason, kept on a timeline that never loses a replaced figure.
- **Revision arrears:** when a revision reaches back into a month already paid (up to 6 months), the run shows the difference per person, including PF and ESI, and pays it only when ticked. Nothing is paid twice.
- **Expected salary:** a forecast of this month's salaries across all projects at any point in the month, so funds can be kept ready.
- **Pay status:** pay, hold, and "don't pay" for people leaving in the month.
- **Statutory payments:** PF, ESI, PT and TDS due and remitted, with due dates.
- **Proof of payment:** a bank or UPI screenshot, voucher or challan attached to each advance and each statutory payment.
- **Payslips:** shared by signed, expiring link.
- **Payroll register:** PDF, plus a bank transfer letter.
- **Phone layouts:** card layouts for paying from a phone.

### 5. Meals

- Meals are marked on the attendance sheet against each food vendor.
- **Prices that change over time:** prices per vendor and meal, with effective dates. Past bills always use the price in force on that day.
- **Vendor bill checking:** bills for any range of days are compared with the meals recorded, then approved as billed, as computed, or at a custom amount.
- **Vendor statement PDF:** a price breakdown, day by day, and optionally names of who ate.
- **Payments:** payments that post to project expenses automatically.

### 6. Transport and accommodation

- **Transport:** a balance-due headline, one card per vehicle with what is owed and the oldest unpaid charge, and tap-to-see breakdowns.
- **Employee transport or errands only:** each vehicle is marked for staff pickups and drops or for errands only. History is kept either way.
- **Gas pickups:** a gas pickup by our own vehicle creates a pending transport errand automatically.
- **Accommodation:** site housing and rent tracking, including a room taken mid-month paid by days together with the next month's rent.

### 7. Transport vendor portal (new)

- **No account needed:** each transport vendor gets a personal link and a PIN on their phone.
- **Their own PIN:** a PIN set by the office is temporary; the vendor chooses their own, which renews every 30 days. Easy PINs are refused, and wrong PINs lock the page.
- **In their language:** English, Hindi and Gujarati on every screen, remembered on the phone.
- **Trips for approval:** vendors log trips with where they started and ended, and see what has been approved and paid.
- **Activity:** time on the page, device, network address and location, shown to Admins next to staff activity.

### 8. Site supplies: gas

- **Built around runs:** each truck visit is one run, with one vendor and a delivery challan (required), the full cylinders brought and the empties taken back.
- **Stock per site:** full and empty counts per site, with opening stock, "used up", lost and damaged. Supervisors can't record lost or damaged cylinders.
- **Charge per run:** product quantity × rate, plus GST, plus freight with 18% GST. This matches the vendor's invoice to the rupee.
- **Invoices, payments and deposits:** an invoice per run, payments against the vendor, and cylinder deposits.
- **Low-stock alerts:** a phone notification to Operations at most once a day per gas.
- **Corrections:** Admin edits in place with a full change history, and a read-only JSL portal badge.

### 9. Site supplies: equipment hire and rented items

- **Cranes and hired machines:** logged by hours and stretches of work. A bill claims the stretches it covers, so the same work can never be billed twice.
- **Rented items (new):** one card per vendor, with each item delivered across several deliveries, what has gone back and what is still on site.
  - **Deliveries:** a delivery note, vehicle and driver for the JSL entry, items in the portal's units, rates and a deposit. "Repeat delivery" fills a new one from earlier ones.
  - **Returns:** returns per vendor, taken off the oldest delivery first; a part return stops rent for what went back, with minimum days respected.
  - **Rent and billing:** rent to date from each delivery's date, and four billing cycles (month end, month in advance, fixed days in advance, on return) that say when the next bill is due.
  - **Bills checked:** vendor bills are compared item by item per delivery. Quotations are kept on the vendor and can fill a delivery's rates.

### 10. Purchases and vendor credit (expanded, formerly Inventory)

- **Bills with approval:** bills go through submit, review and approve, with photo capture of the bill.
- **Purchase vendors:** name, GSTIN, bank details, credit terms and an optional credit limit that warns before it is passed.
- **Paid now or To pay:** paid by the office with a reference, or in site cash with who paid; a credit vendor's bills start as To pay.
- **Vendor payments:** pay ticked bills or a lump sum that clears the oldest first; part payments; a printable statement for any period. The database refuses paying more than is owed.
- **"Got the bill":** an entry recorded without a bill becomes the bill when it arrives, with its items and stock kept. Duplicate bills are refused.
- **JSL portal:** authorised bills go out by themselves from 08:30 each working morning. Every MRR a bill has had is kept, and an Admin can raise a new MRR for what is not on the portal yet.

### 11. Inventory: tools and equipment register

- **Stock ledger:** stock by site from a movement ledger, so stock is always worked out from movements, never typed in.
- **Transfers:** two steps (dispatch, then receive), with good and damaged counts.
- **Delivery Challan:** printed in CIPCO's own format. Long lists go on an attached Inventory List.
- **Opening stock:** container opening stock of 380 items loaded at CSL.
- **Link from purchase bills:** bill lines link into the register using fuzzy name matching (spellings, synonyms and sizes) that learns names people actually use, with a "To add" list for what is not in the register yet.

### 12. Commercial: quotations, work orders, invoices

- **Quotations:** built from a quote library and standard clauses, then exported to PDF or Word.
- **Work orders and invoices:** work orders per client and running-account GST invoices as PDFs, with the seal and signature on or off.
- **Records:** clients, vendors, sites and locations.

### 13. Money: expenses, bills, deposits, payments due

- **Expenses:** one page, Due and Spent together, with posts from every module.
- **Expected for the month:** everything to pay this month at any point in the month: unpaid bills, salaries, rent, and meals, trips, gas and crane hours projected to the month end.
- **Bills:** every bill and receipt from every module in one place, each file once. Filter, find entries without a bill and possible duplicates, attach a missing bill, and download several as one PDF with a cover list or as a ZIP.
- **Deposits:** money handed over to be returned (water, electricity, cylinders) is kept out of Spent while it is held; what is kept back is posted as a cost.
- **Payments due:** every unpaid vendor, run and bill, with a PDF report.
- **Forecast:** cash forecast and project reports.

### 14. Documents and files

- **PDF & scan (new, Admin):** merge, reorder, rotate, crop and straighten, delete, ID card front and back on one page, fill and sign (with seal), black out, passport photo sheets, portal-size photos and signatures, background removal, and "under N KB". Everything happens on the device; nothing is uploaded.
- **Scanner on every upload (new):** a picked file opens crop, straighten and clean-up first. Aadhaar front and back go onto one page (including a password-locked e-Aadhaar), passport photos crop to 35 × 45 mm, iPhone HEIC photos convert, and large files shrink.
- **In-app viewer (new):** bills, documents, photos and the app's own PDFs open inside the app with zoom, rotate, download, share and previous/next, on every phone.

### 15. Administration

- **Users and roles:** link logins to employees and disable logins completely (credentials stop working).
  - Leavers are disabled automatically after their last working day.
- **Permissions matrix:** No access, View, Create, Edit or Full per module per role.
- **Practice mode (new):** a trainee uses their real role and sees real data, but nothing they save reaches the database.
- **Company page (new):** company details, registrations, bank account, documents, and the seal and signature that every PDF uses. A change reaches every document within a minute.
- **Activity log:** each user's and each transport vendor's sessions, with device, IP address, approximate location and pages visited, kept for 1 month.
- **Menu search:** forgiving of typos, with "/" to jump to it.
- **Settings:** settings, mail templates and the JSL portal worker for automated portal entries.

## Platform-wide capabilities

These run under every module, and they are what make the app hard to fool and safe to hand to site staff.

| Capability | What it does |
| --- | --- |
| Roles and permissions | 6 roles and a per-module matrix with five levels. Money is never shown to Supervisors or Site Engineers |
| Security in the database | Rules are enforced by the database itself (row-level security and guard triggers), not just the screens. A bypassed screen still can't change a locked record |
| Audit trail | Who entered, edited, voided or approved what, and when. Records are voided rather than deleted, and edits keep a change history |
| Ledgers, not balances | Stock, dues, vendor credit and balances are always summed from the entries, so a figure can't drift from its records |
| Generated documents (16 formats) | Offer and appointment letters, exit letters, payslips, payroll register, bank letter, quotation (PDF and Word), invoice, delivery challan with inventory list, vendor meal statement, payments due, gas order, joining forms, ESIC details, bill bundles |
| Signed share links | Expiring, tamper-proof links for letters, payslips, photos and company documents, ready to send on WhatsApp |
| Notifications | Phone push notifications for unmarked days, low gas stock and approvals |
| Location | Entries carry their location; a map view of sites |
| Files | Every upload scanned, cleaned and compressed on the phone, stored securely and opened in the app |
| Languages | Vendor portal in English, Hindi and Gujarati; candidate instructions in 11 languages |
| Excel | Import and export (staff lists, inventory, reports, bills as CSV) |
| Login control | Logins can be fully disabled, sessions ended immediately, and leavers disabled automatically |
| Activity log | Sessions, pages, device, IP address and approximate location per user and per vendor, kept for 1 month |
| Phone, tablet, desktop | Phone bottom bar, tablet icon rail, full desktop sidebar; card views where tables don't fit |
| Dark mode | Throughout the app |
| Automation | Scheduled jobs: day watch, login cut-off, data pruning, the JSL portal worker and its 08:30 morning send |

## Monetary value and build time, feature by feature

At a mid-size Indian agency's blended rate of about ₹3 lakh per person-month, the ops app is worth **₹99 lakh – ₹1.26 crore** (33–42 person-months). The website is worth **₹3–6 lakh**, which brings both to **about ₹1.0–1.3 crore**.

### Ops app by module

| Module | Main features | Effort (person-months) | Value (₹ lakh) | Build time, 1 developer (weeks) |
| --- | --- | --- | --- | --- |
| Discovery and specifications | Process mapping of every site workflow, roles and rules | 2 – 2.5 | 6.0 – 7.5 | 8 – 10 |
| UI/UX design | Phone, tablet and desktop layouts, dark mode, card views, three-language vendor screens | 2 – 2.5 | 6.0 – 7.5 | 8 – 10 |
| People: onboarding, employees, offboarding | Application links, police stations, ESIC pack, employee file, head office, exit checklist, exit letters, rehire | 2.5 – 3 | 7.5 – 9.0 | 10 – 12 |
| Payroll | Pay from attendance, salary revisions and arrears, expected salary, statutory, proof of payment, payslips, register | 2.25 – 3 | 6.75 – 9.0 | 9 – 12 |
| Commercial | Quotations (PDF and Word), quote library, clauses, work orders, GST invoices, clients | 2 – 2.5 | 6.0 – 7.5 | 8 – 10 |
| Purchases and vendor credit | Approvals, purchase vendors, credit, payments, statements, "Got the bill", JSL MRR history and morning send | 1.75 – 2.25 | 5.25 – 6.75 | 7 – 9 |
| Users, permissions, activity, practice mode, company page | Five-level permissions, login control, activity with location, practice mode, company details and seal | 1.5 – 2 | 4.5 – 6.0 | 6 – 8 |
| Expenses, expected for the month, deposits, payments due | Due and Spent, month-end projection, deposits, payments-due PDF, forecast | 1.5 – 2 | 4.5 – 6.0 | 6 – 8 |
| Attendance | Daily sheet, location proof, day close and verification, day grants, nudges | 1.5 – 2 | 4.5 – 6.0 | 6 – 8 |
| Site supplies: gas | Runs, challans, full/empty stock, charges with GST, invoices, low-stock alerts, edit history | 1.5 – 1.75 | 4.5 – 5.25 | 6 – 7 |
| Rented equipment | Deliveries, repeat deliveries, returns, rent to date, billing cycles, quotations, bill checks | 1.25 – 1.5 | 3.75 – 4.5 | 5 – 6 |
| PDF & scan and upload scanner | On-device PDF toolkit, Aadhaar and passport handling, HEIC, locked PDFs | 1.25 – 1.5 | 3.75 – 4.5 | 5 – 6 |
| Documents (16 formats) | Letters, slips, challans, statements, invoices, quotations, registers, ESIC pack, bundles | 1.25 – 1.75 | 3.75 – 5.25 | 5 – 7 |
| Dashboard | Needs-attention list, sites today, charts with table views, compliance dates | 1 – 1.25 | 3.0 – 3.75 | 4 – 5 |
| Transport vendor portal | Link and PIN lifecycle, three languages, trips for approval, vendor activity | 1 – 1.5 | 3.0 – 4.5 | 4 – 6 |
| Meals | Vendor prices with dates, bill vs records, approvals, vendor statement PDF | 1 – 1.25 | 3.0 – 3.75 | 4 – 5 |
| Inventory: tools and equipment register | Movement ledger, two-step transfers, delivery challan, fuzzy matching from bills | 1 – 1.25 | 3.0 – 3.75 | 4 – 5 |
| Bills hub and in-app viewer | All bills in one place, duplicates, PDF/ZIP bundles, viewer on every device | 0.75 – 1 | 2.25 – 3.0 | 3 – 4 |
| Transport and accommodation | Vehicle balances, employee transport, errands, automatic gas errands, rent and part months | 0.75 – 1 | 2.25 – 3.0 | 3 – 4 |
| Site supplies: equipment hire | Crane and machine hours, stretches of work, verification, bills | 0.75 – 1 | 2.25 – 3.0 | 3 – 4 |
| Testing, project management, deployment | QA across 6 roles and the vendor portal, release, training, hosting setup | 4.5 – 5.5 | 13.5 – 16.5 | runs throughout |
| **Total, ops app** | | **33 – 42** | **99 – 126** | **13–16 months with a team of 4** |

### Website

| Item | Value (₹ lakh) | Build time |
| --- | --- | --- |
| Custom design and 21 pages (home, about, services, 6 service pages, projects, 11 project pages) | 2.5 – 4.5 | 6 – 8 weeks |
| Interactive capacity scale, portfolio filters, enquiry form | included above | included above |
| Copywriting | 0.3 – 0.8 | 2 – 3 weeks |
| Plant and site photography | 0.4 – 1.5 | 1 week |
| **Total, website** | **3 – 6** | **8 – 10 weeks** |

### What the same work would cost elsewhere

| Who builds it | Ops app | Website | Timeline |
| --- | --- | --- | --- |
| Freelancers (2–3 people) | ₹30 – 60 lakh | ₹0.6 – 1.5 lakh | 18–24 months; high risk of stalling partway |
| Mid-size Indian agency (the basis above) | ₹99 lakh – ₹1.26 crore | ₹3 – 6 lakh | 13–16 months |
| Tier-1 Indian product studio | ₹1.3 – 2.1 crore | ₹6 – 12 lakh | 11–13 months |
| US/EU agency | ₹4.5 – 8 crore ($550k – 950k) | ₹12 – 35 lakh | 11–13 months |
| Off-the-shelf (Zoho, ERPNext) customised | ₹20 – 40 lakh in year 1; covers less than half | not applicable | 5–8 months |

Add **25–50%** for change requests, which this app has needed constantly as processes were refined. Add maintenance of 15–20% of the build cost each year. The realistic first-year cost from an agency is then **about ₹1.4–2.1 crore**.

## Pros of the application

The app's biggest advantage is that it fits how CIPCO actually works on site, and changes in days when the process changes.

1. **Built for CIPCO's own processes.** Meals by vendor, gas runs with challans, rented items with JSL entries, the exit hold rule and CIPCO's challan format are built in. No off-the-shelf product has them.
2. **One system instead of many.** HR, attendance, payroll, site supplies, purchases, inventory, commercial and expenses share one database. Nothing is re-typed between Excel sheets, WhatsApp and paper.
3. **Money is checked, not trusted.** Vendor bills (meals, gas, cranes, rentals, purchases) are compared with what was recorded on site before they're approved. Overcharges and double billing show up immediately.
4. **Management sees the whole company in one page.** The dashboard and "Expected for the month" show what needs attention and what has to be paid, without asking anyone.
5. **Hard to fool.** Rules are enforced in the database. Records are voided rather than deleted, edits keep their history, entries carry location and time, and payments carry proof.
6. **Safe to hand to site staff and vendors.** Supervisors and Site Engineers see only what their role needs and never see money. Vendors see only their own trips. Trainees can practise on real data without changing it.
7. **Works on a phone at the site.** Phone, tablet and desktop layouts; a scanner on every upload; files open inside the app; push notifications.
8. **Paperwork comes out ready.** 16 document formats are generated from the records with the company's own seal and signature, and shared by secure link.
9. **Fast to change.** 39 releases went live in the 17 days to 29 Nov 2026, each in hours or days rather than agency change-request cycles.
10. **Low running cost.** About ₹4,000–8,500 a month in hosting, against ₹15–25 lakh a year for an agency maintenance contract at this size.
11. **CIPCO owns it.** The code, the data and the database belong to CIPCO. There are no per-user licence fees and no vendor lock-in.

## Unique selling points

CIPCO's platform is unusual because it ties site reality to money: what happens at the gate, in the mess and on the attendance sheet decides what gets paid.

| USP | Why it matters | Who else offers it |
| --- | --- | --- |
| **Vendor bill verification from site records** (meals, gas, cranes, rentals) | CIPCO knows the correct bill before the vendor sends it, and can hand the vendor the breakdown to bill against | Generic ERPs record the bill; they don't check it against site records |
| **Gas managed by truck run** | Challan, cylinders in and out, full/empty stock and the invoice per run, matched to the rupee including freight GST | No product handles industrial gas this way |
| **Rentals billed the way vendors actually bill** | Several deliveries, part returns, minimum days and four billing cycles per vendor, with each bill checked item by item | Rental modules in ERPs assume one item, one contract |
| **Client portal automation** | JSL portal entries go out by themselves each morning, with every MRR kept | Specific to CIPCO's clients |
| **Vendor self-service in their language** | Transport vendors log their own trips on a phone link in Hindi or Gujarati, with no account and a PIN they choose | Vendor portals usually need logins, and English |
| **Month-end money in advance** | "Expected for the month" and expected salary show what has to be paid before the month ends | Usually built by an accountant in Excel |
| **Exit process that protects the company** | Pay held by default, a 7-point checklist (ESIC, EPFO, items, login), letters only by rule, logins cut automatically | Most HR tools stop at a resignation date |
| **Time-boxed access and practice mode** | One past day opened for one person for 1–24 hours; trainees use real screens without changing data | Rare even in large HR suites |
| **Documents handled on the phone** | Aadhaar front and back, locked e-Aadhaar, passport photos and PDF jobs done on the device, never uploaded to a third party | Usually separate apps that upload documents elsewhere |
| **Tools register that understands site language** | Fuzzy matching links a bill line like "grinder 4in" to the catalogue's "Angle Grinder 4 inch" and learns names | Inventory tools need exact item codes |
| **Full login control with an activity trail** | Disable a login completely; see each user's and vendor's sessions, pages, device and location | Usually enterprise-tier only |
| **Website that sells engineering** | Tonnage scale, named client projects and spec sheets that link to services, with a qualified enquiry form | Most industrial sites are brochure pages |

## Running costs and how the values were worked out

Keeping both products online costs about **₹4,000–8,500 a month**, whoever built them.

| Item | Monthly cost |
| --- | --- |
| Database, logins and storage (Supabase Pro) | ₹2,100 – 4,000 |
| App hosting (Vercel Pro) | about ₹1,700 per seat |
| File storage and email | ₹200 – 1,000 |
| Website hosting | ₹0 – 1,500 |
| Domain | about ₹100 (₹1,200 a year) |

**Method and assumptions**

- The ops app's scope was measured from its code on 29 Nov 2026: 42 screens, 63 server routes, 106 components, 81 migrations, about 23,800 lines of TypeScript and 8,700 lines of SQL. The code is written densely; an agency would typically produce 55,000–70,000 lines for the same features.
- Effort was estimated per module in person-months for a mid-size Indian agency: discovery, design, build, testing and project management.
- Value = effort × a blended rate of ₹3 lakh per person-month (the typical range is ₹2.5–3.5 lakh).
- The website's scope comes from a review of www.cipcogroup.com on 12 Nov 2026. Its platform and hosting could not be confirmed from outside.
- Rates are market estimates, not quotes. Actual agency quotes vary with the city, the team and how fixed the scope is. Getting two or three quotes against this document would confirm them.
- Prices exclude GST.
