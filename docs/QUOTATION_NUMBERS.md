# Quotation numbers by financial year and month

## The idea

Quotations were numbered by calendar year with a four-digit running number (CIPCO/OPS/QTN/2026/0105). They are now numbered like the invoices, by the Indian financial year, with the month in the number:

**CIPCO/OPS/QTN/26-27/12/112**: financial year 2026-27, December, running number 112.

- **Financial year:** of the date printed on the quotation (April to March). 31 March 2027 is 26-27; 1 April 2027 is 27-28.
- **Month:** of the date printed on the quotation, not the day it is issued.
- **Running number:** three digits, through the whole financial year. It does not restart each month (…/12/113, then …/01/114). It starts again at 001 each April.
- A revision adds " Rev. 1" after the number, as before.

Quotations issued before keep their numbers (0104, 0105). Letter and HR reference numbers are unchanged.

## How to use it

Nothing changes on screen: **Issue** gives the next number in the new form. Set the quotation's date before issuing, because the month and year come from it.

## The one-off on 28 Dec 2026

CIPCO/OPS/QTN/2026/0106 was issued on 28 Dec 2026 and had not been sent. At the user's decision it was renumbered into the new series as **CIPCO/OPS/QTN/26-27/12/112**, so the series continues from 113, and its opening was changed from "our lowest offer" to "our most competitive offer". New quotations also start with "most competitive offer".

## Engineering

- `supabase/migrations/2026-12-quotation-ref-fy.sql`: `next_ref(p_kind, p_date default null)` replaces `next_ref(p_kind)`. For a quotation it counts in `ref_counters` under kind `quotation_fy` and the financial year's starting year (the old `quotation` counter is left as it was). Other kinds are numbered as before, so the letter routes call it unchanged. Staff only, as before. The one-off lifts the reference-number lock (`quotation_guard_trg`) for one update and is skipped once done.
- `src/app/api/quotations/issue/route.ts` passes the quotation's date. `DEFAULT_INTRO` in `src/lib/quote.ts` says "most competitive offer".
- Test: `tests/db/quotation-ref-fy.test.mjs` (13).

## Not done

- A quotation's date can still be changed after it has its number; the number keeps the month it was given.
