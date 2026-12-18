# Hired machines: hires, documents, monthly rent, diesel and operators

**Where:** Site supplies → **Machines** (tabs: Machines · Diesel · Bills & payments). Operators we feed or house also appear on **Attendance** and **Accommodation**.
**Built:** 18 Dec 2026. Migrations `2026-12-machines-hire.sql`, `2026-12-machines-monthly.sql`, `2026-12-machines-diesel.sql`, `2026-12-machines-operators.sql`.
Older parts of the same area: hour logging and on-call rates in [SITE_SUPPLIES.md](SITE_SUPPLIES.md) §7–8.

---

## 1. Why it was built

Until now the app knew one way of hiring a machine: an **inside vendor on call**. Patel Cranes works inside the JSL plant. We call the Hydra, it works a few hours, we pay by the hour, and nobody asks for papers.

There are other ways we hire machines (cranes, faranas, forklifts, manlifts and anything else rented):

| | Inside vendor, on call | Outside vendor, short hire | Monthly hire |
|---|---|---|---|
| Example | Patel Cranes at JSL | A Hydra from outside the plant for 2 days | A farana for 3 months |
| Papers | None | Machine: **RC, insurance, Form 10, PUC**. Operator: **licence, Aadhaar** | Same as outside |
| Charge | Fixed hourly / daily | Fixed hourly / daily | Fixed **monthly rent**, sometimes with overtime, Sundays and a breakdown cut |
| Diesel | Vendor's | Vendor's | **Ours**, bought at a pump in cans, sometimes with a charge to ferry them |
| Operator | Vendor's | Vendor's | Vendor's man, but **we may pay his salary**, give him **a room** and **food**: each optional |
| Changes | — | — | The vendor may **swap the machine or the operator** at any time |

The module had to answer four questions:
1. Is this machine and its operator **allowed** on site? Are the papers there and in date?
2. What should the vendor's **monthly bill** be?
3. Where did the **diesel** go?
4. What does a machine **really cost** per working hour, all in?

---

## 2. The idea in one picture

```
Vendor ──► Hire (one job on one project: on call or monthly, on-hire → off-hire)
             ├── Machines on it, each with dates   ← the vendor swapping a machine ends one row and starts another
             ├── Operators on it, each with dates  ← same for the operator; each stint says: we pay him? room? food?
             ├── Terms (monthly only; every field optional, filled in whenever)
             └── Hour logs (Start / Stop, as before) · Diesel fills · Operator salary payments
Documents belong to the machine and to the operator (not the hire), so they follow them to the next project.
"Inside / outside the plant" belongs to the vendor on that project: Patel is inside at JSL but would be outside at another plant.
```

---

## 3. How to use it

### 3.0 The layout (re-laid out 18 Dec 2026)
Site supplies has three big buttons: **Gas · Machines · Rented items**. Rented items (scaffolding and the like: a deposit and bank details, no papers) is for Operations and Admin.

**Machines** has three tabs:
- **Machines:** the home screen.
  - **Needs attention** lists only what you can act on: papers missing or expiring, hours to verify, diesel to approve, bills to approve, a machine with no rate or rent. Each line opens the place to fix it.
  - **One card per machine on hire**, with one big **Start / Stop**.
  - The switch above the cards shows **On hire**, **All hours** (every machine's log by day) or **Ended**.
  - **+ Add machine** (Operations / Admin) is three steps: Vendor → Machine → Operator.
- **Diesel:** the cans, purchases and fills.
- **Bills & payments:** vendor bills, and under them **Equipment vendors** (details, bank account, "works on this project", "from outside this plant").

**Tap a card** to open that machine's own page (beside the list on a computer, full screen on a phone):

| Section | What is there |
|---|---|
| Overview | The operator and what we give him (food, room, salary); earlier machines and operators on the hire |
| Hours | This machine's log by month; add a stretch |
| Documents | The machine's 4 papers and the operator's 2 (outside vendors only) |
| Diesel | Fills into this machine, litres per hour |
| Money | The rate (on call) or monthly terms, what it cost, salary payments, link to the vendor's bills (Operations / Admin) |

The **⋯** button holds the rare actions: vendor changed the machine, vendor changed the operator, add an operator, end this hire.

In the sections below, "on the hire" means on the machine's page.

### 3.1 Opening a hire (Operations or Admin)
**Machines → + Add machine** (three steps; the rate or the monthly rent can be typed in step 2 or left for later).
1. Choose the **vendor**, **On call** or **Monthly**, and the **on-hire date**. "For" is an optional label, e.g. "pipe rack erection".
2. Tick **Vendor is from outside this plant** if it is. This applies to every hire from that vendor on this project. It can also be changed later under Bills & payments → Equipment vendors.
3. **Machine:** pick one of the vendor's machines, or type a new one (name, type, registration number).
4. **Operator** (optional): pick one, or type a new one (name, phone, licence number, last 4 digits of Aadhaar). Only the last 4 digits are stored; the card itself is uploaded as a document.
5. **Open hire.** The vendor is linked to the project automatically. A monthly hire gets an empty set of terms to fill in.

On-call rates are on the machine's page under **Money**.

### 3.2 Documents (outside vendors)
Each machine and operator on an outside hire shows chips such as **RC ✓ · Insurance: 12 d left · Form 10 missing**. Open **Documents** to see them.
- **Upload** (Site Engineer, Operations, Admin). Use a photo or a PDF. Insurance, Form 10, PUC and the licence need a **valid until** date; the number is optional. A new copy replaces the old one, and the old one is kept.
- **Allow without** (Admin only). Allow one document, or all of them, without a copy, and give a reason, e.g. "electric manlift, no RC" or "copy with the vendor, coming Monday". The warning stops. **Withdraw** brings it back.
- **Reminders.** 30 days before, 7 days before and on the day a document expires, the Admin and the project's Site Engineers get a notification. This happens only while that machine or operator is on an active outside hire, and only between 9 am and 9 pm.

### 3.3 Starting a machine (Supervisor, Site Engineer and above)
On **Today**, each machine on hire today has a Start / Stop button, as before.
- **Outside machine with a paper missing or expired:** the card shows ⚠ and what is missing. Start opens a box listing it, with **Start anyway**. The site can always start: work is not held up. The **Admin gets an urgent notification**, at most once per machine per day, and the log keeps a red "started without: …" chip for good.
- **No operator recorded** on an outside hire counts as a missing paper.
- **Monthly machine:** Start and Stop also ask for the **hour-meter reading** and a **photo of the meter**. Both are optional; the photo comes from the camera only. Readings show on the log. Only the Site Engineer and above can change a reading later, or a Supervisor their own entry within 24 hours.
- A machine that is **not on a hire that day cannot be logged**, and the database refuses it too.

### 3.4 The vendor swaps the machine or the operator (Site Engineer, Operations, Admin)
On the hire:
- **Vendor changed the machine:** give the date the new one arrived, pick or type the new machine, and say why (optional). The old machine's stretch ends the day before. Its operator moves to the new machine. The **hire and its rent carry on**.
- **Vendor changed the operator:** the same for the operator. Food, room and salary settings carry over to the new man, and can be changed.
- **+ Another machine / + Add an operator:** for a second machine or a relief operator.
- **Went back / Left:** ends one machine or operator without a replacement.
- The earlier machines and operators are listed under each section.
- On an outside hire, the new machine or operator's documents are asked for straight away.

### 3.5 Monthly terms (Operations / Admin; money)
**Fill in terms** on a monthly hire. Every field can stay blank and be filled in later; the app only checks what is there.

| Field | What it does |
|---|---|
| Rent per month (before GST), GST % | Charged per calendar month: rent × days on hire that month ÷ days in the month |
| Billed | Calendar month at month end / in advance / every 30 days (for reference) |
| Included hours a day + overtime ₹/h | Hours worked past the included hours on any day are overtime |
| Sundays: included / paid extra + ₹ per Sunday | A Sunday with any work counts once |
| Breakdown allowed (h a month) | Breakdown hours past this come off the rent as days: hours ÷ included hours a day (or ÷ 24), × rent ÷ days in the month |
| Other terms, quotation | Free text, and the quotation file |

Breakdown is the existing **Machine broke down** tick on an hour log.

### 3.6 Bills (Operations / Admin)
On **Bills & payments**, a monthly vendor's bill is checked against **rent for the bill's dates ± overtime, Sundays, breakdown, + GST**. Each part is shown as a line, and anything not entered yet is listed as a warning.
- Hours on a monthly machine are **covered by the rent**. They have no ₹ next to them in the log, and they are never claimed by an on-call bill.
- On-call machines still have their stretches claimed one by one, as before.

### 3.7 Diesel (anyone on the site; approval by Operations / Admin)
**Diesel → Bought diesel:** date, pump, litres, the amount on the bill, a bill photo, and **ferrying the cans** (₹ and how it came, e.g. "auto, 2 trips").
- A Supervisor's or Site Engineer's entry waits for **Approve** by Operations or the Admin. Operations' and the Admin's own entries are approved as they are saved.
- **Approved = posted to Expenses**, category **Diesel**: one line for the fuel and one for the ferrying.
- Voiding an approved purchase takes its expenses off.

**Diesel → Filled a machine:** which machine, when, litres, and the hour meter if it can be read.

The tab shows:
- **in the cans at site** (bought − poured)
- the month's litres, ₹ and ferrying
- **litres per hour per machine**, by the hour meter where there are two readings, otherwise by logged hours

A jump in litres per hour means a leak, idling, or diesel going missing.

### 3.8 The operator: salary, room, food
On the hire, **What we give him** (per operator stint):
- **We give him food** (Site Engineer and above). He appears on **Attendance → Daily sheet → Machine operators** with Present / Absent and breakfast, lunch and dinner. His meals are billed to the food vendor at the same price as everyone's: Meals page, the vendor's meal statement (with names: "Ramesh (machine operator)") and Payments due.
- **Room** (Operations / Admin). Pick one of the project's rooms. He appears on **Accommodation → Overview → Machine operators staying**. Room rent is per room, so nothing is added.
- **We pay his salary** (Operations / Admin). Set the amount per month or per day, then **Record a payment** (date, period, amount, reference, proof). Each payment posts to Expenses, category **Machine operators**.

He **never** goes on Payroll, PF / ESI, Form IV or the compliance pack. His attendance is in its own table.

### 3.9 What it cost
Every hire shows **What it cost** for this month or last (Operations / Admin):
- **Machine charge:** rent ± hours for monthly, or hours × rate for on call
- **GST**
- **Diesel:** litres poured into its machines × that month's average pump price
- **Operator salary paid**
- **Total**, and **₹ per working hour**

For a monthly hire, if any machine of the same type has an hourly on-call rate, it also shows what those hours would have cost on call, and **the number of hours a month above which monthly pays off**.

---

## 4. Who can do what

| | Supervisor | Site Engineer | Operations | Admin | Viewer |
|---|---|---|---|---|---|
| See hires, machines, operators, document status | own projects | own projects | yes | yes | yes |
| Open, change or end a hire | – | – | yes | yes | – |
| Swap or add machines and operators, add a new machine or operator | – | own projects | yes | yes | – |
| Upload documents | – | own projects | yes | yes | – |
| Allow without a document, withdraw it | – | – | – | **yes** | – |
| Start / Stop with a warning, meter reading | own projects | own projects | yes | yes | – |
| Diesel: record purchases and fills | own projects | own projects | yes | yes | – |
| Diesel: approve, void any | – | – | yes | yes | – |
| Operator food (and marking him on Attendance) | marking only | yes | yes | yes | – |
| Operator room, salary, payments | – | – | yes | yes | sees |
| Monthly terms, costs, bills | – | – | yes | yes | sees |

Aadhaar files open only for the Site Engineer, Operations, Admin and the Viewer. Quotations and salary proofs open only for Operations, Admin and the Viewer.

---

## 5. How it is engineered

### Tables

| Migration | Tables / columns |
|---|---|
| `2026-12-machines-hire.sql` | `equipment_hires`, `equipment_hire_units` (machine × dates), `equipment_operators`, `equipment_operator_stints` (operator × dates), `equipment_docs` (every copy; newest unarchived = current), `equipment_doc_waivers`, `equipment_doc_notices` (reminders sent). Columns `gas_project_vendors.outside`, `equipment_logs.hire_id`, `equipment_logs.docs_warning`. Machine types widened to crane / farana / forklift / manlift / truck / other |
| `2026-12-machines-monthly.sql` | `equipment_hire_terms` (money), `equipment_logs.hmr_start / hmr_end / hmr_start_path / hmr_end_path` |
| `2026-12-machines-diesel.sql` | `diesel_purchases`, `diesel_fills` |
| `2026-12-machines-operators.sql` | Columns `pay_by_us`, `room_id`, `food` on stints. Tables `equipment_operator_pay`, `equipment_operator_payments` and `operator_days` (operator attendance and meals) |

### Rules held by the database (not just the screen)
- **A log needs a hire.** `equipment_log_hire` runs after the old log guard. It finds the hire the machine was on that day and refuses the log if there is none. It also writes `docs_warning` from `machine_doc_issues()`, so the document check cannot be skipped from a phone. An AFTER trigger notifies the Admins (deduped per machine per day).
- **Document check:** `machine_doc_issues(project, item, day)`, built on `machine_doc_issues_of`. It is empty for inside vendors. Otherwise it lists the machine's missing or expired papers and those of every operator on that machine that day, or "No operator recorded". The screen repeats the same rules in `src/lib/machines.ts` (`docStates`, `machineIssues`) with the same wording.
- **Hires** are opened and changed by Operations / Admin only. Opening one links the vendor to the project.
- **Machines and operators on a hire** belong to the hire's vendor and start within the hire's dates. One machine is never on two hires at the same time.
- **Waivers** are Admin-only, stamped with who and when. They are never edited, only withdrawn.
- **Documents:** a new copy archives the previous one, and copies are never deleted. Insurance, Form 10, PUC and licence need a date.
- **Meter readings:** the closing reading comes with the Stop. Later changes are for the Site Engineer and above, or the Supervisor's own entry within 24 hours. The meter cannot run backwards.
- **Diesel:** site entries are `pending`. Only Operations / Admin approve. Approved and live = expense lines (`source` `diesel` and `diesel_transport`); anything else = none. Fills must be for a machine on hire that day.
- **Operator salary payments** need "we pay him" on that stint and post an expense (`source` `operator_payment`). **Operator meals** need "food" on the stint, and only within the stint's dates.
- **Money** (terms, operator pay and payments, room list) is readable only by Operations, Admin and the Viewer.

### Existing data
The first migration turned every equipment vendor linked to a project (that has machines) into an **inside, on-call hire** from its first log, with its machines on it, and tied the old logs to it. Patel Cranes' Hydra at JSL therefore carries on exactly as before. Re-running the migration adds nothing.

### Code

| File | What |
|---|---|
| `src/lib/machines.ts` | Pure maths: document states, start-up issues, monthly rent, diesel in cans, price per litre, litres per hour |
| `src/components/supplies/useMachineData.ts` | Loads one project's hires and everything on them; upload helper |
| `src/components/supplies/MachinesView.tsx` | Machines tab (`MachinesHome`: attention list, cards, all hours), `MachinePage` (sections, ⋯ actions), `AddMachine` (three steps), and the Diesel tab |
| `src/components/supplies/useEquipment.tsx` | Start / Stop (warning, meter), log entries, the rate box, the vendors box, monthly logs priced as "in the rent", the monthly bill check (`monthlyCompute`), the outside ticks |
| `src/components/OperatorDays.tsx` | The operators block on Attendance |
| `src/components/accommodation/OperatorStays.tsx` | Operators in rooms |
| `src/app/api/machines/upload`, `/file` | Files under `machines/<project>/<what>-…` (`what` = doc, aadhaar, meter, diesel, quotation, proof), with role checks per kind |
| `src/app/api/cron/day-watch` | Calls `machine_doc_reminders()` every 5 minutes |
| Meals page, `api/vendor-statement`, `lib/paymentsDueData.ts` | Add `operator_days` meals to the food vendor's numbers |
| `tests/db/machines.test.mjs` | 47 database checks for all of the above |

---

## 6. Cases covered, and what is not

**Covered**
- Inside vendor on call: unchanged.
- Outside vendor, short hire (day or hourly rate): documents, warning, Admin told, override.
- Monthly hire with any mix of terms, filled in whenever: rent pro-rata across months, overtime, Sundays, breakdown cut.
- Machine swapped, operator swapped, second machine, relief operator, early return.
- A document expiring mid-hire: reminders at 30, 7 and 0 days, and the warning on Start once it lapses.
- Diesel bought by anyone on site, approved into Expenses, ferrying charges, stock in cans, litres per hour.
- Operator paid by us or not; housed or not; fed or not. Any combination, per stint.
- True monthly cost per hire and ₹ per working hour; break-even against on-call.

**Not covered (yet)**
- A **vendor self-entry page** where the vendor types in machine and operator details and uploads the papers, for us to approve. This would build on the transport vendor portal's link + PIN; it is on the to-do.
- Mobilisation and demobilisation charges: the vendors include them in the rent. If one ever charges, it shows as a difference on the bill.
- Operators' **tea** is not counted per person; tea stays per round.
- The **Forecast** does not add operator meals yet (small amounts).
- A vendor with **both** an on-call and a monthly hire on the same project: its bills still claim the on-call stretches one by one and add the monthly rent for the bill's dates. This works, but keeping separate bills for each is clearer.
- Diesel bought for something other than a hired machine (a generator, our own vehicle): record it as a normal expense.

---

## 7. Change log
- **18 Dec 2026:** built (all four steps).
- **18 Dec 2026:** re-laid out around the machine: 7 tabs became 3 (Machines · Diesel · Bills & payments), a "Needs attention" list, a page per machine, a three-step "Add machine"; Rented items became its own button; "Machines & rates" was folded into the machine's page and Bills & payments. No database change.
