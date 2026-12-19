# ESIC e-Pehchan card reading

## The idea
Every ESIC-covered worker has an e-Pehchan card with a 10-digit Insurance Number (IP number). The number is needed on the ImportEmployee sheet, the registers and the ESIC challans. It used to be typed in by hand, and most records had none even though the card was uploaded. Now the app reads the number from the card with Gemini and saves it on the record when it is safe to.

## How to use
- **New cards:** upload the card in the employee's Documents tab, under "ESIC e-Pehchan card". A message under the checklist says:
  - the number that was saved, or
  - why it was not saved (then type it in, or use "Fill in from documents").
- **Cards already uploaded (Admin):** Employees → Export → "Read ESIC numbers from uploaded e-Pehchan cards". It reads every card whose person has no ESIC number yet, a few at a time. At the end it lists:
  - the numbers saved
  - the cards to check by hand
- **Fill in from documents:** the e-Pehchan card is now one of its document types (with Aadhaar, PAN and bank). It shows the number with the other fields and checks it against them.

## Cases covered
The number is saved without review only when every check passes:
- The person has no ESIC number yet. A number already there is never replaced, even one typed in while the reading ran.
- The file really is an ESIC card.
- The number has exactly 10 digits.
- The name on the card matches the record. Names in a different order or with initials count as a match ("R Kumar" = "Ramesh Kumar"); a different name does not.
- The date of birth on the card matches the record, when both have one.
- No other employee already has that number.

Anything else is reported as "needs checking", with the reason, and nothing is saved.

Other cases:
- Rejected candidates are skipped.
- A card that was already tried today is not read again by the bulk button. Repeated clicks move on instead of paying for the same reading twice.
- Each reading is logged in `ai_calls` (feature `esic_read`) and counts against the daily Gemini cap in Settings. When Gemini is switched off or the cap is used up, nothing is read and the reason is shown.

## Engineering
- `src/lib/esicRead.ts`, `readEsicFor()`: reads one person's card and checks it. Runs on the server, with the admin client. The file is fetched from R2, so it only works where the R2 keys are (Vercel).
- `src/lib/esicBatch.ts`, `readEsicBatch()`: up to 6 people per call (inside the 60 s limit). Returns `remaining` so the caller can keep going.
- `POST /api/ai/read-esic`:
  - `{ employeeId }` for staff (on upload)
  - `{ all: true }` for Admin only (the button)
- `POST /api/cron/esic-read`: the same batch, for a scheduled job or a one-off run with the `x-cron-secret` header.
- `src/lib/idRead.ts`: the "esic" document kind for "Fill in from documents" (prompt, schema, `tidyIds`, `esicValid`, `idChecks`, `idFills`).
- No migration: `ai_calls.feature` is free text, and `employees.esic_no` already existed.
- Tests: `tests/payroll/id-read-esic.test.ts`.
