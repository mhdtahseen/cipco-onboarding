# ESI: the contribution, the statement, and the compliance pack

## The idea

The client asks for the ESI papers with every bill: the contribution statement, the challan and the payment receipt, for each month. The app already worked out the employee's 0.75% on the payroll; it did not work out the employer's 3.25% for everyone, had no statement to file from, and the compliance pack had no ESI item. Now it has all three. Filing and paying are still done by hand on the ESIC portal: the app cannot do either.

## The rule the app applies

Who is covered follows the Code on Social Security, 2020 (user's decision, 29 Dec 2026). What the 4% is charged on follows the labour consultant's ESIC filings for October and November (user's decision, 30 Dec 2026).

- **Wages under the Code** are the higher of basic pay and half of total pay. There is no DA in the salary structure. A daily wage has no allowances, so the whole wage counts.
- **Covered** when those wages are ₹21,000 a month or less, tested on the monthly rate:
  - salaried with basic at or under half of pay (basic ₹15,000, or 50% of gross): up to **₹42,000 a month**
  - basic above ₹21,000: not covered, whatever the total
  - daily wage: up to **₹21,000 a month** (26 days), about ₹807 a day
- **Contribution:** 4% of the person's **full pay** for the month (basic, allowances, arrears paid in the month, overtime):
  - employee's 0.75%: rounded up to the next rupee for each person
  - employer's 3.25%: on the month's total wages, rounded up once (as ESIC works it out). The statement shows each person's 3.25% to the paisa and the month's rounded total.
- **October 2026:** the compliance pack leaves out the PF deducted that month (special allowance lowered by it, see COMPLIANCE_PACK.md), and the consultant filed those lowered figures. The ESI follows the pack: October's salaried pay is taken without that PF.
- **The employee's 0.75% is deducted from pay from December 2026** (user's decision, 30 Dec 2026), for everyone covered, daily-wage workers included: a deduction "ESI (employee)" on the slip, not in the employer's cost. **For October and November 2026 the company bore it**: nothing was deducted, and nothing is recovered later. The ESI Act allows the employee's share to be taken only from the wages of the same month, so it could not be recovered now in any case. The statement's "Employee's share borne by" column says Company or Employee by month.
- **Due:** the 15th of the next month.

`ESI_BASE` in `src/lib/payroll.ts` is "gross" (the 4% on full pay). From 29 to 30 Dec 2026 it was "code" (the 4% on the Code's wages, half of pay for salaried staff); no payroll was run under it. Setting it back to "code" changes only what the 4% is on. The salary calculator (offer letters, CTC and in-hand structures) is not changed: it still shows ESI on the old ₹21,000-of-gross test, so a structure's gross is worked out as before.

Earlier (28 Dec 2026) the app applied ₹21,000 of gross pay. JSL asked for everyone under ₹42,000; with this structure the Code's rule gives that for salaried staff, and not for a daily wage above about ₹807.

## How to use it (Admin)

Each month, after the payroll is approved:

1. **Payroll → Statutory → ESI contribution statement → Excel.** The sheet "<month> portal upload" has the covered people in the ESIC portal's column order (IP number, name, days, wages).
2. **On the ESIC portal** (employer login): file the monthly contribution with those rows, generate the challan, pay it.
3. **Back in Payroll → Statutory, on the ESI card: Record payment.** Enter the amount, date and challan number, and attach the three papers: challan, contribution statement and payment receipt.
4. **The bill's compliance pack** then shows item 9 (ESI, before Professional Tax) as ready for that month, and prints the app's ESI statement followed by those papers.

The ESI card shows the month's amount (both shares), what is remitted and what is left, like PF and Professional tax. The statement can also be opened as a PDF, for one month or several, for one project or all.

### The months missed (October and November 2026)

Their payrolls were approved under the old rule. They are not changed: both shares are worked out again under the rule from what each line stored (its monthly rate, and the month's basic, allowances, arrears and overtime), wherever they are needed (the ESI card, Expenses → Due, the statement, the pack).

JSL, against the consultant's filings:

| Month | People | Wages | Employee | Employer | Total | Filed |
|---|---|---|---|---|---|---|
| October | 9 | ₹1,01,514 | ₹762 | ₹3,300 | ₹4,062 | ₹4,062 |
| November | 11 | ₹2,54,745 | ₹1,913 | ₹8,280 | ₹10,193 | ₹11,082 |

November's filing totals ₹2,76,981 of wages, but its printed rows add to ₹2,54,745: ₹22,236 of wages (₹167 of employee's share) belongs to someone not on the app's payroll (to be asked of the consultant). With them it would be ₹11,082. The company bears both shares. Interest at 12% a year runs from the 15th of the following month.

## Engineering

- `src/lib/payroll.ts`: `ESI_WAGE_CEILING`, `ESI_BASE`, `esiWages`, `esiEmployer` (3.25% on a month's wages, rounded once), and the cover test in `wagePart`. On a line the shares are rounded once on the person's whole month (pay, arrears, overtime); the employee's share is never deducted and is in `er_total`; a new line stores `snapshot.esi_rule` ("full-2026-12") and `snapshot.esi_wages` (all of the month's ESI wages).
- `esiOfLine` gives cover, wages, the employee's share and the employer's 3.25% to the paisa for any stored line (from the recorded wages for lines run under the rule, worked out again for older ones). Given `pay_month` in `PF_HIDDEN_MONTHS`, the pay is lowered by the line's PF, as `hidePf` does in the pack. `statutoryTotals(lines, ptCompany, payMonth)` adds the employee's shares and rounds the employer's once on the total wages; the ESI card and Expenses → Due pass the month. `esiData` rounds each month's employer share the same way.
- `src/lib/esiStatement.ts` (`esiData`), `src/lib/pdf/esiStatement.ts` (`esiPages`, PDF and Excel), route `/api/payroll-esi?from=&to=&project=[&fmt=xlsx][&seal=0]`.
- `src/components/payroll/StatutoryTab.tsx`: an ESI payment takes three papers (challan, contribution statement, receipt); the statement section.
- Compliance pack: item 9 `esi`, before Professional Tax (the items after it moved down one) in `src/lib/compliance.ts` (not applicable when nobody is covered; missing until each covered month has a payment with a paper; can be marked not applicable with a reason), `factsOf` (`esiDue`, `esiProof`), the pack PDF and the pack screen.
- `ESI_DEDUCT_FROM = "2026-12"` and `esiBorneBy(month)` in `src/lib/payroll.ts`: from that month the line adds the "ESI (employee)" deduction and leaves the employee's share out of `er_total`.
- No migration: ESI payments and their paper kinds were already in the tables.
- Paid: October ₹4,062 and November ₹11,082, both on 30 Dec 2026, recorded with their challans on JSL.
- Tests: `tests/payroll/esi.test.ts` (24, including October and November against the filings); `tests/payroll/overtime.test.ts` checks ESI on all of the overtime.

## Cases covered

- Covered: daily wage up to ₹21,000 a month (₹800 a day yes, ₹810 no); basic ₹15,000 up to ₹42,000 (₹42,100 no); basic above ₹21,000 never. Nothing deducted for October and November 2026; deducted from pay from December 2026.
- A payroll approved before the rule shows both shares under it without being edited; arrears count in the month paid.
- October's salaried pay without its PF, as in the pack and as filed (₹19,278 and ₹14,236); every other month as paid.
- The employer's share rounded once a month: October ₹1,01,514 → ₹3,300, as filed.
- Overtime is in the wages, in full; a one-off addition is not.
- The pack: not applicable with nobody covered; missing, naming the month, until the payment and a paper are recorded; ready when every covered month has them.

## Not done

- The portal's own upload file is an .xls template: the rows are copied into it by hand.
- Interest and damages for late payment are not worked out.
- The salary calculator still shows ESI on the old test (see above).
- A worker registered under another employer's ESIC code is not detected.
- Not tried in the browser yet.
