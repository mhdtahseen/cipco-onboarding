# ESI: the contribution, the statement, and the compliance pack

## The idea

The client asks for the ESI papers with every bill: the contribution statement, the challan and the payment receipt, for each month. The app already worked out the employee's 0.75% on the payroll; it did not work out the employer's 3.25% for everyone, had no statement to file from, and the compliance pack had no ESI item. Now it has all three. Filing and paying are still done by hand on the ESIC portal: the app cannot do either.

## The rule the app applies

The user's decision, 29 Dec 2026, under the Code on Social Security, 2020:

- **Wages for ESI** are the higher of basic pay and half of total pay. There is no DA in the salary structure. A daily wage has no allowances, so the whole wage counts.
- **Covered** when those wages are ₹21,000 a month or less, tested on the monthly rate:
  - salaried with basic at or under half of pay (basic ₹15,000, or 50% of gross): up to **₹42,000 a month**
  - basic above ₹21,000: not covered, whatever the total
  - daily wage: up to **₹21,000 a month** (26 days), about ₹807 a day
- **Contribution:** 4% of the month's ESI wages: 0.75% employee, 3.25% employer, each rounded up to the next rupee per person. Overtime and arrears are part of total pay, so they count through the half-of-pay test.
- **The company bears the employee's 0.75% for everyone.** Nothing is deducted from pay.
- **Due:** the 15th of the next month.

`ESI_BASE` in `src/lib/payroll.ts` is "code" (the 4% on those wages). If the labour consultant says the 4% is on total pay, change it to "gross"; nothing else changes. The salary calculator (offer letters, CTC and in-hand structures) is not changed: it still shows ESI on the old ₹21,000-of-gross test, so a structure's gross is worked out as before.

Earlier (28 Dec 2026) the app applied ₹21,000 of gross pay. JSL asked for everyone under ₹42,000; with this structure the Code's rule gives that for salaried staff, and not for a daily wage above about ₹807.

## How to use it (Admin)

Each month, after the payroll is approved:

1. **Payroll → Statutory → ESI contribution statement → Excel.** The sheet "<month> portal upload" has the covered people in the ESIC portal's column order (IP number, name, days, wages).
2. **On the ESIC portal** (employer login): file the monthly contribution with those rows, generate the challan, pay it.
3. **Back in Payroll → Statutory, on the ESI card: Record payment.** Enter the amount, date and challan number, and attach the three papers: challan, contribution statement and payment receipt.
4. **The bill's compliance pack** then shows item 9 (ESI, before Professional Tax) as ready for that month, and prints the app's ESI statement followed by those papers.

The ESI card shows the month's amount (both shares), what is remitted and what is left, like PF and Professional tax. The statement can also be opened as a PDF, for one month or several, for one project or all.

### The months missed (October and November 2026)

Their payrolls were approved under the old rule. They are not changed: both shares are worked out again under the Code rule from what each line stored (its monthly rate, and the month's basic, allowances, arrears and overtime), wherever they are needed (the ESI card, Expenses → Due, the statement, the pack). JSL: October ₹3,432 (9 people), November ₹6,816 (11 people; the ₹1,000-a-day worker is not covered), together ₹10,248. The company bears both shares. Interest at 12% a year runs from the 15th of the following month.

## Engineering

- `src/lib/payroll.ts`: `ESI_WAGE_CEILING`, `ESI_BASE`, `esiWages`, and the cover test in `wagePart`; the employee's share is never deducted and is in `er_total`; a new line stores `snapshot.esi_rule` and `snapshot.esi_wages`. `esiOfLine` gives cover, wages and both shares of any stored line (recorded for lines run under the rule, worked out again for older ones), used by `statutoryTotals`, the statement and the pack.
- `src/lib/esiStatement.ts` (`esiData`), `src/lib/pdf/esiStatement.ts` (`esiPages`, PDF and Excel), route `/api/payroll-esi?from=&to=&project=[&fmt=xlsx][&seal=0]`.
- `src/components/payroll/StatutoryTab.tsx`: an ESI payment takes three papers (challan, contribution statement, receipt); the statement section.
- Compliance pack: item 9 `esi`, before Professional Tax (the items after it moved down one) in `src/lib/compliance.ts` (not applicable when nobody is covered; missing until each covered month has a payment with a paper; can be marked not applicable with a reason), `factsOf` (`esiDue`, `esiProof`), the pack PDF and the pack screen.
- No migration: ESI payments and their paper kinds were already in the tables.
- Tests: `tests/payroll/esi.test.ts` (20); `tests/payroll/overtime.test.ts` checks ESI on overtime under the rule.

## Cases covered

- Covered: daily wage up to ₹21,000 a month (₹800 a day yes, ₹810 no); basic ₹15,000 up to ₹42,000 (₹42,100 no); basic above ₹21,000 never. Nothing deducted from anyone's pay.
- A payroll approved before the rule shows both shares under it without being edited; arrears count in the month paid.
- Overtime is in the wages; a one-off addition is not.
- The pack: not applicable with nobody covered; missing, naming the month, until the payment and a paper are recorded; ready when every covered month has them.

## Not done

- The portal's own upload file is an .xls template: the rows are copied into it by hand.
- Interest and damages for late payment are not worked out.
- The salary calculator still shows ESI on the old test (see above).
- A worker registered under another employer's ESIC code is not detected.
- Not tried in the browser yet.
