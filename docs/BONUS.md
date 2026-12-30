# Statutory bonus: the record, Form C and the compliance pack

## The idea

JSL's HR wants the 8.33% statutory bonus paid **every month as an advance**, with the payment proof and the Bonus Register (Form C) in each bill's compliance pack. The law pays bonus once a year. A principal employer does not want to chase a contractor whose people have already left, so it asks for the bonus month by month.

The app had no bonus at all. The pack's items 11 and 13 were fixed as "No bonus is paid". Now the bonus is a record of its own, one line per person per wage month. It is paid outside the payroll (a bank transfer), the payment is recorded on the line with its UTR and proof, and the pack is made from these lines.

## The rule (the user's decisions, 30 Dec 2026, with JSL's HR)

- **Who:** everyone with **30 paid days** with us in the accounting year (April to March), counted up to the month being settled. From then the bonus is due for **every month of the year they were paid in**, the earlier ones included. Someone at 13 days in November is settled in December, for November and December.
- **Paid days** are the payroll's, weekly offs included. A joining month paid as arrears in the next run (for example "Arrears 27 Oct to 31 Oct (5 days)" on November's slip) counts for the month it was earned in.
- **On what:** **8.33% of the basic earned in the month.** There is no dearness allowance in our salary structure, so Basic + DA is just basic. A daily wage is all basic. The arrears carry the same basic share as the month's own pay (for example basic ₹15,000 of ₹40,000).
- **No cap.** The law works the bonus on ₹7,000 or the minimum wage, whichever is higher, where basic is above that. The user chose to pay on the full basic (about ₹640 more for October and November than the capped figure). Paying more than the law asks is allowed.
- **Not for:** anyone whose basic for a full month is over ₹21,000, or anyone dismissed for theft or fraud, violence, wilful damage (sabotage) or sexual harassment. Dismissal for another reason (for example insubordination) does not take the bonus away.

The rates and lists are constants at the top of `src/lib/bonus.ts`: `BONUS_RATE`, `BONUS_WAGE_CEILING`, `BONUS_MIN_DAYS`, `BONUS_DISQUALIFY`.

## Engineering

- **Table** `bonus_payments` (`supabase/migrations/2026-12-bonus.sql`): project, employee, wage month, paid days, basic, rate, amount, then the payment: paid on, mode (bank, UPI, cheque, cash), reference (UTR), proof path (`bonus/<project>/…`), note.
  - One live line per person per wage month (a partial unique index).
  - Never deleted. The amount is never edited: void the line and add it again.
  - The payment is recorded once. After that only its proof (and the note) can change.
  - Read with View in Payroll; add, pay and void with Create. A viewer can read.
- **Calculation** `src/lib/bonus.ts` (pure): `splitLine` splits a payroll line's basic and paid days between its own month and the month before (the joining arrears); `proposeBonus(lines, people, records, asOf)` gives the lines to add when settling up to a month, and who is left out and why.
- **Server** `src/lib/bonusStatement.ts`: `bonusRows` (the live lines of some months, with name, father's name, date of birth, designation and bank details), `payTo` (the amount per person, with the account their salary is paid into: their own, or the linked employee's, `src/lib/payee.ts`).
- **Papers** `src/lib/pdf/bonus.ts`:
  - **Form C**, one page set per wage month, in the Payment of Bonus Rules' columns: days worked, basic, bonus payable, the deduction columns (all nil), net payable, amount actually paid, date paid, signature.
  - **Payments** of a month with date, mode and UTR (pack item 11, before the proofs).
  - **Payment statement**: how much to transfer to whom, with bank, account number and IFSC. Internal only (it has account numbers).
  - Excel: the payment statement and a Form C sheet per month.
- **Route** `/api/payroll-bonus?from=YYYY-MM&to=YYYY-MM&project=<id>&doc=pay|formc[&fmt=xlsx][&all=1][&seal=0]`. Admin only.
- **Screen** `src/components/payroll/BonusCard.tsx`, in Payroll → Statutory, settling up to the month on screen.
- **Proof upload**: `/api/payroll/proof` takes kind `bonus`.
- **Compliance pack** (`src/lib/compliance.ts`, `complianceServer.ts`, `pdf/compliance.ts`):
  - Items 11 and 13 are now generated.
  - With no bonus line in any month of the bill: the signed "no bonus" note, as before.
  - With lines: item 11 is each month's payments then the proofs (each file once); item 13 is each month's Form C. A month without lines gets a one-line page.
  - Item 11 is **missing** while any line is unpaid or paid without a proof. Item 13 is ready once the lines exist.
  - The undertaking's "The Payment of Bonus and receipt" enclosure follows the months with bonus.
- **Tests** `tests/payroll/bonus.test.ts` (14): the October and November figures (₹18,444 for 10 people), the arrears split, the exclusions, December's catch-up, and the pack states.

## How to use it (Admin)

Each month, after the payroll is approved:

1. **Payroll → Statutory**, pick the month. The **Statutory bonus** card shows the lines **to add**: everyone due, every month not yet settled. Open "Not due yet or not eligible" to see who is left out and why. Click **Add these lines**.
2. **Payment statement (PDF)** lists how much to transfer to whom, with the account on file. Make the transfers outside the payroll. Narration: "Statutory bonus <months>".
3. **Record the payment:** tick the lines paid (or **Tick all unpaid**), then **Record payment**: date, how, UTR, and the proof (the bank statement or the transfer confirmation). One file can cover all the ticked lines. Paid each person separately? Tick one line at a time so each keeps its own UTR. A proof can also be added later on each line (**+ Proof**).
4. The bill's compliance pack picks it up: item 11 (payments and proofs) and item 13 (Form C). **Form C (PDF)** is also on the card.

A wrong line: **Void** it. It is then proposed again, worked out from the payroll.

## Cases covered

- Joining month paid as arrears in the next run: counted for the month it was earned in, at the month's basic share.
- Under 30 days by the month settled: left out, with the count; settled later for every month once they cross 30 in the same accounting year.
- Left before reaching 30 days: never proposed.
- Left after reaching 30 days: proposed like anyone else, paid to the account on file.
- Paid into another person's account (the employee's "pay into another person's account" link, as their salary is): the statement shows that person's account, marked "(<name>'s account)".
- No bank details on file and no link: the payment statement says so.
- Basic over ₹21,000 a month (a part month scaled to the whole month): left out.
- Dismissed for theft or fraud, violence, wilful damage or sexual harassment: left out. Any other dismissal: included.
- A line already added (paid or not): not proposed again.
- Bulk transfer: one UTR and one proof for many lines. Separate transfers: one line at a time.
- Bill with no bonus at all: the signed "no bonus" note. Bill with bonus in some months only: the other months are named.
- Before the migration is run: the card asks for it; the pack works as before.

## Not built

- **Form D** (the annual return): filed once after the accounting year ends. Form C says so.
- **The bonus inside CTC** (a bonus line on the salary slip carved out of the special allowance): needs a signed revision letter per person and a new salary component. Discussed with the user, not built.
- **An optional appointment-letter clause** saying CTC includes the statutory bonus.
- **The ₹7,000 / minimum-wage cap** as a setting: the user chose no cap.
- **Posting to Expenses:** the bonus transfers are not posted to the project's expenses.
- **Someone paid on two projects in the same month:** one line per person per month, so only the first project gets it.

## History

- **30 Dec 2026:** built. October and November: 10 people, ₹18,444 (basic, no cap, paid days). Migration `2026-12-bonus.sql` run 30 Dec 2026.
