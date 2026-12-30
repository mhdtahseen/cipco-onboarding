# Contract labour pay format (the client's table)

## The idea

The client's HR gave a "Compensation & statutory benefits" table for contract labour: Basic Pay, Dearness Allowance, Advance Bonus @ 8.33%, Leave Wages, Holiday Wages, Gross Monthly Wages, then Employer PF, Employer ESIC, Gratuity and CTC. It is the same set of columns as the Form I wage register. Our usual structure (Basic, HRA, Special allowance) has no DA, bonus, leave or holiday rows.

The user's decision (30 Dec 2026): keep each person's **gross the same** and show it in the client's rows, **uncapped**: all of the pay sits in those rows, with no special allowance. A capped version (Basic held at ₹15,000 with the rest as a special allowance) was looked at and not chosen: a special allowance is not on the Labour Codes' list of excluded items, so it can be counted as wages on inspection.

Nobody is on this format until their salary is set to it. The usual structure works exactly as before.

## The formulas

```
Basic + DA ("wages", W) = Gross ÷ 1.158941        1.158941 = 1 + 8.33% + 5% + 8 ÷ 312
DA            = the notified VDA: ₹72.50 a day, ₹1,885 a month (26 days)
Basic         = W − DA
Advance bonus = 8.33% of W
Leave wages   = 5% of W
Holiday wages = the rest (8 paid holidays a year ÷ 12 = 2.564% of W; it takes the rounding)

Employer PF   = 13% of W, on at most ₹15,000 (only when PF is applicable to the person)
ESI           = when W is ₹21,000 or less: 0.75% + 3.25% of the gross
Gratuity      = 4.81% of W, a provision in the CTC
CTC           = Gross + employer PF + employer ESI + gratuity
```

The rates are constants in `src/lib/salary.ts` (`CONTRACT`): Gujarat Zone II, skilled, 1 Oct 2026 to 31 Mar 2027. **To be confirmed against the notification**; they are revised every April and October.

| Gross | Basic | DA | Bonus | Leave | Holiday | ESI? | Gratuity |
|---|---|---|---|---|---|---|---|
| ₹16,106 | ₹12,012 | ₹1,885 | ₹1,158 | ₹695 | ₹356 | Yes | ₹668 |
| ₹35,000 | ₹28,315 | ₹1,885 | ₹2,516 | ₹1,510 | ₹774 | No | ₹1,453 |

- **The floor:** Basic + DA should be at least the minimum wage (₹13,897 a month skilled), so the gross at least ₹16,106 a month or ₹620 a day. The salary editor warns below it.
- **ESI stops** above ₹24,338 gross (Basic + DA ₹21,000). The editor says to take workmen's compensation cover for such a person.

## What it changes, and what it does not

- **The money does not change.** Gross, PT and overtime are as before. Attendance, paid holidays and leave work as built. The rows are fixed shares of what the person earned in the month: a month with two absent days scales every row.
- **The bonus is inside the gross**, as one of the rows. Nothing is added on top for a person on this format. The line records it (`snapshot.bonus`) so Form C and the pack show it. A bonus still owed from before the switch (for example December's, for someone who had not reached 30 days) is paid on top once, as before.
- **ESI cover narrows:** salaried staff above ₹24,338 leave ESI. The usual structure covered them up to ₹42,000.
- **PF** is on Basic + DA (capped at ₹15,000) when applicable.
- **Gratuity** appears in the CTC as a provision. It is not paid monthly.

## How to use it (Admin)

1. **Employee → Salary:** tick **Contract labour format (JSL)** under "Salary structure". The table shows the client's rows, monthly and annual, with the deductions, net in-hand, and the CTC with gratuity. It works for a monthly salary and for a daily wage.
2. Save it as a **salary revision from a date** (the first of a month), keeping the gross the same.
3. From that month the **slip** shows Basic salary, Dearness allowance, Advance bonus, Leave wages and Holiday wages. **Form I** fills its DA, Advance Bonus, Leave Wages and Holiday Wages columns from the slip.
4. **Letters:** the Annexure of an offer or appointment letter prints the client's table for a person on this format.

## Engineering

- `src/lib/salary.ts`: `SalaryCfg.structure` ("standard" | "contract"), `CONTRACT`, `CONTRACT_FACTOR`, `contractSplit(gross, daMax)`, `isContract`. `Month.c` holds the rows and the gratuity; on this format `Month.basic` is Basic + DA together (what PF, ESI cover and gratuity work on) and `Month.special` the other three rows together. `contractRows` builds the Annexure. No migration: the salary is stored as JSON.
- `src/lib/payroll.ts`: `wagePart` tracks what was earned on the format (`Part.c`: gross, Basic + DA, DA); `computeLine` writes the five earnings, records the inside bonus, skips the on-top bonus for the month, and stores `snapshot.structure`.
- `src/lib/bonus.ts`, `src/lib/ptStatement.ts`, `src/lib/pdf/compliance.ts`: read the new earning labels.
- `src/components/SalaryEditor.tsx`: the tick box and the table.
- Tests: `tests/payroll/contract-structure.test.ts` (25).

## Cases covered

- The client's own table (₹16,106) to the rupee; the rows always add up to the gross.
- From a gross, a net in-hand or a CTC; a daily wage.
- A part month; PF when applicable; ESI on and off at the ₹24,338 edge.
- Switching in January with December's bonus still owed: paid on top once, January's inside.
- The usual structure untouched.

## Not built

- **Switching people over:** each person needs a salary revision from the chosen date. Not done; it changes people's records.
- **A minimum-wage table** by skill category and zone, with its half-yearly revisions. One rate (skilled, Zone II) is a constant for now.
- **Signed revised letters** for existing staff: moving the bonus inside the gross lowers what they receive compared with a bonus on top, so it needs their agreement, or a higher gross.
- **ESI until the contribution period ends:** someone already insured may have to stay covered until 31 March even when their wages cross the ceiling. The app stops ESI from the switch month. To be confirmed with the consultant before the switch.
- **Leave and holiday wages as strict provisions** (leave days and holidays then unpaid): not done; days are paid as before.
- Professional Tax follows the Maharashtra rules, as everywhere in the app.
- Not tried in the browser yet.
