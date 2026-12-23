# Appointment letter: its date, and the optional clauses

## 1. Dated the day they arrived

### The idea

An appointment letter is often issued some days after the person reached the site. It should carry the date they arrived, not the day the office got round to issuing it. So the appointment letter has a tick for its date.

### How to use it

Employee → **Letters** → **Appointment letter**. Next to "Stamp seal & signature":

- **Date it the day they arrived (Dec 12, 2026)**: ticked by default. The letter is dated their arrival date (Details → "Arrived on site").
- Untick it and the letter is dated **today**.
- No arrival date recorded: the box is greyed out ("no arrival date recorded: dated today") and the letter is dated today. Add the arrival date in Details to use it.

**Preview PDF** shows the date it will carry. Once issued, the letter keeps that date: downloading it again later prints the same date. Offer letters are always dated today (no tick).

### Engineering

- `src/components/LettersTab.tsx`: the tick (`fromArrival`), sent as `date_from_arrival` only for an appointment letter when an arrival date exists.
- `src/app/api/letters/route.ts`: works out the date. With `date_from_arrival` it reads `employees.arrived_on` on the server (the browser never sends a date), refuses when there is none or it is in the future, and uses it for the preview and for `letters.issued_on` on issue. Otherwise today (India time).
- No database change: `letters.issued_on` already existed (default today); the issued PDF (`src/lib/letterPdf.ts`) prints `issued_on`.
- The reference number still comes from `next_ref` (the current year's series), whatever the date.

### Cases covered

- Ticked with an arrival date: preview and issued letter carry the arrival date.
- Unticked: today.
- No arrival date: box disabled, today; a request asking for it anyway is refused with a message.
- Arrival date in the future: refused, with the message to untick.
- Offer letters: unchanged (today).

### Not done

- Not tried in the browser yet.
- The reference number's year follows the issue day's series, not the arrival date (they differ only across a new year).

## 2. Optional clauses (2026-12-23)

### The idea

The appointment letter is required for every employee under the Labour Codes, and is the company's evidence in a dispute. The seven original clauses left out the type of employment, overtime, leave, safety, absence, verification and the full and final settlement. Seven clauses were added for these. All are **optional: off unless ticked** on the letter.

| Clause | Says |
|---|---|
| **Nature of Employment** | Regular or On-call (`{{employment_type}}`, from the Employment card); deployment linked to the client contract; on-call paid only for visit days |
| **Hours of Work, Overtime and Holidays** | 9 h a day with one weekly off; extended hours approved in advance and paid as overtime; declared holidays paid, worked holiday at double; weekly off worked: comp-off within 30 days or double pay |
| **Leave** | 1.5 days a month (no start date printed), proportion in the joining / leaving month; absence beyond the balance is LOP; carry forward up to 30; unused leave paid at exit (not on absconding) |
| **Safety, PPE and Site Rules** | Client's induction, medical, gate pass; PPE recorded against the person, worn always, returned; no alcohol or drugs; breaches up to termination |
| **Conduct, Discipline and Absence** | Misconduct list incl. harassment; **3 consecutive working days absent without prior notice or permission** → notice, final notice, then treated as absconded from the first day of absence |
| **Documents and Verification** | Aadhaar, PAN, bank, UAN, Form 32 & 33, PCC must be genuine; false information found at any time ends the employment |
| **Termination, Exit and Full & Final Settlement** | 30 days' notice (or basic in lieu) in probation and after confirmation; immediate for gross misconduct; return ID, PPE, tools; F&F within 2 working days |

### How to use it

Employee → **Letters** → **Appointment letter**: the new clauses are in the list, unticked. Tick the ones wanted, **Preview PDF**, then issue. Their wording can be changed on the **Clauses** page like any other clause.

The original **Termination of Employment** clause (60 days after confirmation) is still there and still ticked by default. When using **Termination, Exit and Full & Final Settlement** (30 days), untick the old one, or the letter will carry both notice periods.

### Engineering

- `supabase/migrations/2026-12-appointment-clauses.sql`: inserts the seven rows into `clauses` (`letter_type` appointment, `default_on` false), `on conflict (letter_type, key) do nothing`, so running it again never overwrites wording edited later.
- `src/lib/clauses.ts` `buildVars`: new `{{employment_type}}` from `employees.engagement` ("Regular (full-time)" / "On-call (engaged for site visits as required)"); `engagement` added to the `Employee` type.
- Test: `tests/db/appointment-clauses.test.mjs` (9 checks).

### Not done

- The wording should be read once by the labour consultant / CA.
- No skill category (unskilled / semi-skilled / skilled / highly skilled) on the letter: not stored yet.
- Statutory benefits and deductions & recoveries were drafted but not added (the user chose not to).
