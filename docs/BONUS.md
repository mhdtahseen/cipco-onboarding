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

The rates and lists are constants at the top of `src/lib/bonus.ts`: `BONUS_RATE`, `BONUS_WAGE_CEILING`, `BONUS_MIN_DAYS`, `BONUS_DISQUALIFY`, `BONUS_IN_SALARY_FROM`.

## Paid with the salary, from the wages of December 2026

The user's decision, 30 Dec 2026: **October and November stay a separate payout** (the card below). **From December the bonus is on the salary slip**, paid in the same transfer as the salary. Same rule, same amount; it is on top of the pay, not carved out of it.

- **On the slip:** an earning "Statutory bonus (advance), December 2026: 8.33% of basic ₹15,000", one line per wage month. It adds to gross and net. PT and PF do not change.
- **Who and when:** once the person has 30 paid days in the accounting year, counting this run. Someone who joins in December with 17 days gets nothing on December's slip; January's slip carries December's bonus and January's, two lines.
- **A joining month paid as arrears** in the next run gets its bonus on that run's slip, for the month it was earned in.
- **Leavers:** the bonus is on their last slip, so it is in the full and final settlement figure.
- **ESI:** ESIC counts a bonus paid every month as wages. For someone covered by ESI the bonus is in that month's ESI wages (4% on it).
- **Form C and the pack** read these from the approved payroll line. Paid on = the day the salary was paid, with the salary's mode and reference. There is no separate proof: the salary payment proof (pack item 4) covers it. Item 11 is missing only while that salary is unpaid.
- **The card** no longer proposes December or later months. It says how much is on the month's slips.
- **No bonus on a slip** when: under 30 days so far, basic over ₹21,000 for a full month, dismissed for a listed cause, or the bonus table is not in the database.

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
- **Redact** (31 Dec 2026): a proof opens in the PDF tool's Redact (`RedactDialog`) before it is uploaded, and a proof already uploaded has **Redact** beside it: Save & replace uploads the redacted copy and points every line that carried the old file to it (a bulk transfer has one file for all its lines). The old file stays in storage, linked to nothing.
- **Compliance pack** (`src/lib/compliance.ts`, `complianceServer.ts`, `pdf/compliance.ts`):
  - Items 11 and 13 are now generated.
  - With no bonus line in any month of the bill: the signed "no bonus" note, as before.
  - With lines: item 11 is each month's payments then the proofs (each file once); item 12 is each month's Form C. A month without lines gets a one-line page.
  - Item 11 is **missing** while any line is unpaid or paid without a proof. Item 12 is ready once the lines exist.
  - The undertaking's "The Payment of Bonus and receipt" enclosure follows the months with bonus.
- **With the salary** (no migration): `bonusInput(pastLines, person, records, runMonth)` in `src/lib/bonus.ts` gives a person's standing (paid days so far, barred or not, months still owed); `fetchPayroll` loads it as `d.bonusIn` from the approved payroll of the accounting year, any project; `computeLine(…, bonus)` adds the earnings and records them in `snapshot.bonus`. `bonusRows` adds those as rows marked `with_salary`, with the salary payment's date, mode and reference. Form I's "Advance Bonus" column is filled from the slip.
- **Tests** `tests/payroll/bonus.test.ts` (27, with the salary bonus: 30 days, catch-up, barred, daily wage, ESI wages): the October and November figures (₹18,444 for 10 people), the arrears split, the exclusions, December's catch-up, and the pack states.

## How to use it (Admin)

Each month, after the payroll is approved:

1. **Payroll → Statutory**, pick the month. The **Statutory bonus** card shows the lines **to add**: everyone due, every month not yet settled. Open "Not due yet or not eligible" to see who is left out and why. Click **Add these lines**.
2. **Payment statement (PDF)** lists how much to transfer to whom, with the account on file. Make the transfers outside the payroll. Narration: "Statutory bonus <months>".
3. **Record the payment:** tick the lines paid (or **Tick all unpaid**), then **Record payment**: date, how, UTR, and the proof (the bank statement or the transfer confirmation). One file can cover all the ticked lines. Paid each person separately? Tick one line at a time so each keeps its own UTR. A proof can also be added later on each line (**+ Proof**).
4. The bill's compliance pack picks it up: item 11 (payments and proofs) and item 12 (Form C). **Form C (PDF)** is also on the card.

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
- A bank statement given as the proof: other entries and balances blacked out before upload, or afterwards with Redact (replaced on all its lines at once).
- Bill with no bonus at all: the signed "no bonus" note. Bill with bonus in some months only: the other months are named.
- Before the migration is run: the card asks for it; the pack works as before.

## Not built

- **Form D** (the annual return): filed once after the accounting year ends. Form C says so.
- **The bonus inside CTC** (a bonus line on the salary slip carved out of the special allowance): needs a signed revision letter per person and a new salary component. Discussed with the user, not built.
- **An optional appointment-letter clause** saying CTC includes the statutory bonus.
- **The ₹7,000 / minimum-wage cap** as a setting: the user chose no cap.
- **Posting to Expenses:** the bonus transfers are not posted to the project's expenses.
- **Someone paid on two projects in the same month:** one line per person per month, so only the first project gets it.

- **Someone owed a December-or-later bonus who never gets another payroll run** (no later slip to carry it): not proposed anywhere. Add it by hand as a one-off earning on a run, or ask for it to be built.
- **The re-split into JSL's pay format** (Basic, DA, bonus, leave and holiday wages inside the same gross): planned, not built.

## History

- **30 Dec 2026:** built. October and November: 10 people, ₹18,444 (basic, no cap, paid days). Migration `2026-12-bonus.sql` run 30 Dec 2026.
- **30 Dec 2026 (later):** from the wages of December 2026 the bonus is on the salary slip. On the draft December payroll: ₹5,607 for 11 people; the ten December joiners are caught up in January.
- **31 Dec 2026 (fix):** a basic of exactly ₹21,000 a month was left out as "over ₹21,000" when the person was paid for part of a month: the slip's basic is in whole rupees, and scaling it back up to a full month landed a few paise over (₹15,581 for 23 of 31 days gives ₹21,000.48). The test now gives back the half rupee of rounding (`overBonusCeiling`), on the card and on the slip. ₹21,001 is still out.
