# ESI: the contribution, the statement, and the compliance pack

## The idea

The client asks for the ESI papers with every bill: the contribution statement, the challan and the payment receipt, for each month. The app already worked out the employee's 0.75% on the payroll; it did not work out the employer's 3.25% for everyone, had no statement to file from, and the compliance pack had no ESI item. Now it has all three. Filing and paying are still done by hand on the ESIC portal: the app cannot do either.

## The rule the app applies

- **Covered:** a person whose monthly pay is ₹21,000 or less (the user's decision, 28 Dec 2026: the ₹21,000 rule on gross monthly pay; a daily wage is taken at 26 days). The payroll decides this when the month is run.
- **Contribution:** 4% of the wages paid in the month: employee 0.75%, employer 3.25%, each rounded up to the next rupee per person. Overtime counts as wages; one-off additions and reimbursements do not.
- **Who bears the employee's share:** deducted from a salaried person's pay; for a daily-wage worker the company bears it, so nothing comes off their pay.
- **Due:** the 15th of the next month.

Not settled, for the labour consultant (see the conversation of 28 Dec 2026): whether under the Code on Social Security the ₹21,000 test and the 4% apply to "wages" as the Code defines them (basic pay, at least half of total pay) and not to gross. The client asked for everyone under ₹42,000; the user chose ₹21,000.

## How to use it (Admin)

Each month, after the payroll is approved:

1. **Payroll → Statutory → ESI contribution statement → Excel.** The sheet "<month> portal upload" has the covered people in the ESIC portal's column order (IP number, name, days, wages).
2. **On the ESIC portal** (employer login): file the monthly contribution with those rows, generate the challan, pay it.
3. **Back in Payroll → Statutory, on the ESI card: Record payment.** Enter the amount, date and challan number, and attach the three papers: challan, contribution statement and payment receipt.
4. **The bill's compliance pack** then shows item 9 (ESI, before Professional Tax) as ready for that month, and prints the app's ESI statement followed by those papers.

The ESI card shows the month's amount (both shares), what is remitted and what is left, like PF and Professional tax. The statement can also be opened as a PDF, for one month or several, for one project or all.

### The months missed (October and November 2026)

Their payrolls were approved with the employee's share only. They are not changed: the employer's share is worked out from the wages on those payrolls wherever it is needed (the ESI card, Expenses → Due, the statement, the pack). JSL: October ₹2,720 (7 people, ₹68,000), November ₹3,433 (6 people, ₹85,800). The company bears both shares, as nothing was deducted. Interest at 12% a year runs from the 15th of the following month.

## Engineering

- `src/lib/payroll.ts`: the employer's share is worked out for every covered person (it was tied to `employer_in_ctc`). `esiWagesOf` (the wage items and overtime of a stored line), `esiEmployerOf` (the recorded share, or 3.25% of the wages for a covered line recorded with none), used by `statutoryTotals`.
- `src/lib/esiStatement.ts` (`esiData`), `src/lib/pdf/esiStatement.ts` (`esiPages`, PDF and Excel), route `/api/payroll-esi?from=&to=&project=[&fmt=xlsx][&seal=0]`.
- `src/components/payroll/StatutoryTab.tsx`: an ESI payment takes three papers (challan, contribution statement, receipt); the statement section.
- Compliance pack: item 9 `esi`, before Professional Tax (the items after it moved down one) in `src/lib/compliance.ts` (not applicable when nobody is covered; missing until each covered month has a payment with a paper; can be marked not applicable with a reason), `factsOf` (`esiDue`, `esiProof`), the pack PDF and the pack screen.
- No migration: ESI payments and their paper kinds were already in the tables.
- Test: `tests/payroll/esi.test.ts` (16).

## Cases covered

- A covered person on any salary structure gets an employer's share; a person above ₹21,000 gets none.
- A payroll approved before this (employee's share only) shows the full contribution without being edited.
- Overtime is in the wages; a one-off addition is not.
- The pack: not applicable with nobody covered; missing, naming the month, until the payment and a paper are recorded; ready when every covered month has them.

## Not done

- The portal's own upload file is an .xls template: the rows are copied into it by hand.
- Interest and damages for late payment are not worked out.
- The Code's "wages" definition is not applied (see above).
- A worker registered under another employer's ESIC code is not detected.
- Not tried in the browser yet.
