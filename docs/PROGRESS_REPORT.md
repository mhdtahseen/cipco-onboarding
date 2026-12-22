# Progress: the daily progress report

## The idea

One report per project per day, filled by the project's Site Engineer, so the office knows what the site actually did: the work against the work order, extra work outside it, what held work up, photos, and tomorrow's plan. Manpower is read from that day's attendance, never typed. The office reviews each report or sends it back. A weekly summary (Monday to Saturday) compares the week with the last.

It replaced the old "Sites today" page (`/sites` redirects to `/progress`).

## Who does what

The permission module is `sites`, labelled **Progress** on the Permissions page.

| Role | Level | Can |
|---|---|---|
| Site Engineer | Create | Fill and submit the report for the projects assigned to him in Users |
| Supervisor | View | Read the reports of his projects |
| Operations | Edit | Read, review, send back, change whose side a hold-up was on (and also fill) |
| Viewer | View | Read |
| Admin | all | Everything, and change a report at any time |

From 2026-12-18 to 2026-12-22 Progress was hidden from Site Engineers and Supervisors (`2026-12-progress-hidden.sql`); on 2026-12-22 it was set back to Create / View on the Permissions page, and the reminders started again by themselves.

## How to use it

### The Site Engineer, every working day

1. **Progress → Day**, today. Manpower shows from attendance.
2. **+ Add work** for each thing done: the work-order line (or **Extra work (not billed)**), today's quantity in one of three ways (in the line's unit, % of the line done today, or free text), the area / drawing, exactly what was done, an optional note.
   - **Add and add another** saves the line and opens the form again for the next one, keeping the kind of work, the way the quantity is given and the area / drawing. Only the line, quantity, what was done and the note are cleared.
3. **+ Add hold-up** for anything that stopped work: what held it up, the hours lost, details, and **whose side** it was on (see below). **Add and add another** works here too.
4. **📷 Take photo**: 1 to 5 photos, camera only. Each is stamped with place and time; photos not taken that day, more than the allowed distance from the site pin, or without a location are flagged.
5. **Tomorrow's plan**, then **Submit report**. Due by 7:00 pm; after that it shows as late.
6. **Share on WhatsApp** sends the report as text.

Reminders: 5:30 pm and 6:30 pm to the Site Engineer; at 7:00 pm, if nothing is submitted, the report is late and the Admins are told. Not on Sundays or holidays.

### The office

- **Mark reviewed**, or **Send back** with a note; the Site Engineer fixes it and submits again (the first submission time and the late flag are kept).
- **Change side** on a hold-up (see below).
- **Week**: on time / late / missing, quantities per work-order line for the week and to date, extra work, hold-ups, and this week against last week.
- **Site pin** (Admin / Operations): Progress → Day → Set site pin.

## Tracking from (the first day a report is expected)

**Why:** without it, every past working day with no report counts as missing, including the weeks before the Site Engineer could even see Progress.

Each project has a **Tracking from** date (`projects.progress_from`):

- Days **before** it show as **Not tracked** (grey): not missing, not in the week's on time / late / missing, and no reminders. A report made for such a day anyway still shows.
- **No date** means the project is not tracked yet: no reminders at all, nothing counted as missing. On Progress → Day the office sees "Progress not tracked for this project yet · Start tracking".
- The Admin or Operations sets or changes it on **Progress → Day → Tracking from … · Change** (next to the site pin). Clearing the date stops tracking.
- Every active project started on **Monday 21 December 2026** (`2026-12-progress-from.sql`), the week Progress was shown to the Site Engineers again. A new project starts with no date: set it when its Site Engineer begins.

## Hold-up responsibility (whose side)

**Why:** hours lost on the client's side are the evidence when asking the client for more time or for idle charges; hours lost on our side show where the team loses time.

Every hold-up says whose side it was on:

| Side | Means |
|---|---|
| **Client's side** | Permit, clearance, their shutdown, material (all material is client-supplied), or we were ready and waiting on them, for example a joint inspection they delayed |
| **Our side** | Our people, machines, tools, or a mistake of ours |
| **Neither (weather)** | Rain or weather |

There is no "shared": if we were ready, it is the client's.

**Pre-filled from the kind**, and the Site Engineer can change it before submitting:

| Kind | Starts as |
|---|---|
| Permit, Client clearance, Material, Plant shutdown | Client's side |
| Rain / weather | Neither |
| Other | Nothing: he must choose |

**The office changes it** on a submitted, reviewed or sent-back report: **Change side**, pick the side, say why. The report does not need to be sent back. The change is visible to the Site Engineer under the hold-up ("Changed by the office (name) date; the Site Engineer had put our side. We were ready; the client's crane came at 2 pm"), and he gets a notification. His own first choice stays recorded through later changes; if the office changes it back to his choice, the note disappears.

**Weekly summary:** hours lost per side (client / ours / weather) with last week's figure, then by kind, then each hold-up with its side.

**WhatsApp text:** "• Permit: 2 h (client), came at 11:30".

## Engineering

- Migrations, in order: `2026-12-progress.sql`, `2026-12-progress-geo.sql`, `2026-12-progress-hidden.sql`, `2026-12-progress-side.sql`, `2026-12-progress-from.sql`.
- `projects.progress_from` (2026-12-progress-from.sql): `progress_reminders` skips a project without a date or before it. On the screen, `dayState(…, from)` returns "before" for those days and `discipline` leaves them out; when the column is not there yet (`from` undefined) everything works as before.
- Tables: `progress_reports` (draft → submitted → reviewed / returned), `progress_lines`, `progress_holdups`, `progress_photos`, `progress_notices` (reminders sent).
- `progress_holdups` (2026-12-progress-side.sql): `side` ('client' | 'ours' | 'neither'), and the office's change: `side_was` (the Site Engineer's choice), `side_by`, `side_at`, `side_note`.
  - `progress_side_default(kind)`: the pre-filled side; the screen's `sideDefault` in `src/lib/progress.ts` must match it.
  - Trigger `progress_holdup_side_guard`: on a new hold-up fills the side from the kind and refuses one without a side; never lets the Site Engineer write the office's fields; the side cannot be cleared.
  - `progress_holdup_side(p_id, p_side, p_note)`: office only (`progress_can_review`), not on a draft, not to the same side; passes the submitted-report lock through the `cipco.progress_side` setting, which `progress_child_guard` checks only for hold-up updates; notifies whoever submitted and the project's Site Engineers.
  - Hold-ups already entered got the side of their kind; old "Other" ones show "side not set".
- Screens: `src/app/progress/page.tsx`, `src/components/progress/ProgressDay.tsx` (the day, `SideChips`, "Add and add another"), `ProgressWeek.tsx` (side totals), `ProgressOverview.tsx`; maths and text in `src/lib/progress.ts` (`SIDES`, `sideInfo`, `sideDefault`, `sideSummary`, `shareText`).
- Tests: `tests/db/progress.test.mjs`, `tests/db/progress-geo.test.mjs`, `tests/db/progress-side.test.mjs`, `tests/db/progress-from.test.mjs`, `tests/payroll/progress-side.test.ts`, `tests/payroll/progress-from.test.ts`.

## Cases covered

- Days before the tracking date, or with no date, are never missing and get no reminders; a report made for them still shows; a holiday stays off; re-running the migration keeps a date the office changed.

- A hold-up without a side is refused; Other must be chosen.
- Material, permit, clearance and shutdown start on the client's side; rain as neither.
- The Site Engineer can change the side while the report is a draft or sent back, not once submitted.
- He cannot fake an office change (those fields are reset on his saves).
- Supervisors cannot change the side; the office cannot change it on a draft, or to the side it already has.
- Several office changes keep his first choice; changing back to it clears the note.
- The rest of a submitted hold-up (hours, note) stays locked.
- Running the migration again changes nothing.

## Not done / limits

- One report per project per day: two Site Engineers or two shifts share it.
- Reminders reach a Site Engineer only if he is assigned to the project in Users.
- Not yet tried on a phone in the browser (camera, compression, the new side chips).
- Later ideas: plan against actual, weekly targets and productivity, reported against certified, people per line, quality and safety, a weekly judgement.
