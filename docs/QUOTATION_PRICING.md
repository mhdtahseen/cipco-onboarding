# Quotation pricing: unit rates, what a line includes, and costs we bear

## The idea

A quotation often has to give a price before the quantity is known: the client will decide later how much of the equipment is refurbished or painted. Before this, a line with no quantity printed "₹0/-" and the total read as the price of the whole job. And the supply lists had only two kinds, "client supplies free of cost" and "we provide", so things the client supplies but we pay for (gas, the canteen) sat in the free list and contradicted it.

Now:

1. **Each price line says how it is priced.** Fixed quantity (quantity × rate), **unit rate, quantity by client** (no quantity: prints "As advised by client" and "At actuals", and is not in the total), or lump sum.
2. **Each line can say what it includes and excludes.** Printed under its description in the table: "Includes: …; …" and "Excludes: …".
3. **A third supply list: "Supplied by the client, at our cost"**, with how the cost is settled: paid directly to the client, deducted from our RA bills, or either as mutually agreed.

## How to use it

**A price line.** Choose **Fixed quantity**, **Unit rate, quantity by client** or **Lump sum** above its fields. For a unit-rate line you give the unit and the rate only. The PDF then prints, under the table: "Items 2, 3 and 4 are quoted at a unit rate. They are billed on the quantity advised by <client> and measured at site, at the rates above." The total, if shown, says "Total (fixed-quantity items)"; with no fixed line at all it is left out.

**What a line includes.** Open **What this line includes and excludes** under the line. Add points one per line, from the library or written new. A new point is saved to the library under the line's description (tick off "Also save to the library" to keep it to this quotation), so the next quotation with a line of the same description offers it. If nothing is saved under that description yet, the whole library of includes is offered.

**Supplied by the client, at our cost.** Its own card, between "Client's scope" and "CIPCO's scope". Pick how the cost is settled. The PDF prints the list and then, for example: "The cost of the above will be borne by us, paid directly to MAN Industries or deducted from our RA bills, as mutually agreed."

**Library.** Quotation wording has three more tabs: Client supplies at our cost (with Pre-add to new quotations), Line includes and Line excludes (each filed under a price line).

## Also changed on every quotation

- Rates and quantities print with thousands separators and a space before the unit: 3,000 MT, ₹4,500 / MT. A lump-sum line prints "1 lot · Lump sum".
- Descriptions print as typed (no longer forced into capitals). The table is "Sl. No. · Description · Qty · Rate · Amount", the description column the widest.
- Headings: "Client's scope", "Supplied by the client, at our cost", "CIPCO's scope".
- Every page carries the reference at the foot (left) and "Page x of y" (right).
- `{{client}}'s` in the wording becomes "MAN Industries' scope" for a name ending in s.
- New quotations start with: GST 18% extra · TDS deducted at source as applicable · Payment terms: RA bills fortnightly, payable within 15 days of submission.
- The Word download follows the PDF.

Quotations already issued print the new way when opened again: a line whose quantity was not a number (TBD) now prints as a unit-rate line instead of "₹0/-", and descriptions are no longer in capitals.

## Engineering

- `src/lib/quote.ts`: `QItem.basis` (`qty` | `rate` | `lump`), `includes`, `excludes` (inside `quotations.items`, jsonb: no column); `basisOf` (lines saved before: lump stays lump, a quantity that is not a number is `rate`, the rest `qty`); `itemAmount` (a `rate` line is 0); `itemPrint` (the three cells); `totals().rateOnly`; `rateOnlyNote`; `costSentence`, `COST_MODES`; `TAGGED_KINDS`; `fillClient` (possessive); corrected `DEFAULT_TERMS`. `lump` is kept in step with `basis` because a work order made from a quotation reads it (`src/lib/invoice.ts`).
- `supabase/migrations/2026-12-quotation-pricing.sql`: `quotations.client_cost` (jsonb list) and `client_cost_mode` (`direct` | `deduct` | `either`, default `either`); `quote_library.kind` takes `client_cost`, `item_includes`, `item_excludes`; `quotation_restore` redefined to bring the two columns back (a version kept before the migration comes back with an empty list). Run after `2026-12-quotation-revise.sql`.
- Before the migration: the editor finds the column missing, hides the at-our-cost card (it says the migration is needed) and does not save the two columns; saving a library line of a new kind is refused with the migration message. Everything else works.
- `src/lib/pdf/quotation.ts`: cells laid out once per row (`layout`) so row height and drawing agree; "Includes:" lead-ins (`leadLines`); the rate note; the three lists; footer. `src/lib/docx/quotation.ts`: the same in Word.
- `src/components/QuoteEditor.tsx`, `src/components/LineList.tsx` (tagged kinds), `src/app/quote-library/page.tsx`.
- Tests: `tests/payroll/quote-pricing.test.ts` (20), `tests/db/quotation-pricing.test.mjs` (8).

## Not done

- No check that the quantities the client later advises are entered anywhere: billing at actuals happens on the work order and the invoice as before.
- Not tried in the browser yet.
