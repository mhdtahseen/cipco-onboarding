# Gate passes

## The idea
A person joining a client's plant (JSL) cannot work for long on a temporary entry pass: within its validity (7 days) their file has to be handed to the client, with an ImportEmployee sheet, so that a long-term gate pass is issued. Until now this was tracked on paper and from memory, so documents were missed and nobody could see who was close to the deadline.

The site's Supervisor now runs the whole cycle in the app, from the phone. The office only watches, and steps in when a document does not match or the Supervisor asks.

## How to use

### Supervisor: New joiners → Gate passes
The section lists everyone at the site who does not have a gate pass yet. Each person shows where they are, what is missing and the days left on the temporary pass. Tap a person to open their steps:

1. **Temporary entry pass.** Take a photo of the application form. Tick "HOD approval signed" and "EHS (safety) signed". Enter the safety induction date and the valid-till date.
2. **Documents for the client's file.** Upload Aadhaar, bank passbook, Form 32, Form 33, the fitness report, the PCC and the e-Pehchan card. Each one is ticked when it is in. The ESIC number is read from the e-Pehchan card and saved by itself.
3. **Medical.** Choose FIT or UNFIT and enter the date of the examination (item 9 on Form 32).
4. **Print and submit.**
   - "Print the joining kit": joining form, PF Form 11, Gratuity Form F, Aadhaar and bank passbook.
   - "Police verification form".
   - "ImportEmployee sheet": the sheet the client's HR asks for.
   - "Mark submitted today" when the file is handed in.
5. **Gate pass.** Take a photo of the gate pass, enter its number, and press "Gate pass received: complete". Only the photo completes it.

To send several people together, tick them and use the bar at the top: one ImportEmployee sheet for all of them, and "Mark file submitted" for all of them.

**"Ask the office for help"** sends a note to Admin and Operations, for example when the name on the PCC does not match the Aadhaar.

### Office: Employees
A line above the list shows each project with gate passes pending, how many temporary passes have run out and how many the site asked for help with. Opening it shows the same list the Supervisor uses. The office can also:
- mark people who already held a gate pass before this was built ("Already has one", or tick several and "Already have a gate pass")
- reopen a completed gate pass
- clear a request for help ("Sorted"); the Supervisor is told

### The ImportEmployee sheet
The sheet (from here, and from Employees → Export) now fills:
| Column | From |
|---|---|
| ESICWCNo, CompensationType | the ESIC number on the record (CompensationType = ESIC) |
| MedicalPassFlag, MedicalPassDate | the medical result (FIT / UNFIT) and its date |
| SafetyPassFlag, SafetyPassDate | CLEAR and the safety induction date, when EHS is ticked and the date is entered |

People with no client employee code get the next ones (CIPCO019…) when the sheet is downloaded; the codes are shown and confirmed first.

## Cases covered
- **Who is on the list:** people onboarded and working at a project whose client asks for gate passes (Clients: `gate_pass`, on for JSL), and head-office people linked to the project with "Gate pass" ticked. Not people still in hiring, and not people who have left.
- **Head office:** no medical step and no ESIC documents.
- **What the Supervisor sees:** names and what is done. No Aadhaar or bank numbers. Uploaded documents cannot be opened from the site, except the two photos they took themselves (temporary pass form, gate pass). Of the medical: only fit / unfit and the date.
- **Downloads with personal details** (the sheet, the kit, the police verification form) are only for the people at the Supervisor's own project, and each one is recorded with who and when (`gate_pass_downloads`, readable by Admin).
- **UNFIT:** asks for confirmation, notifies the office urgently and holds the file ("medical: UNFIT" stays in the missing list).
- **ESIC card that cannot be saved safely** (name or date of birth differs, not 10 digits, number already on someone else): the card is kept, the number is not saved, and the office is asked to check.
- **Submitting with something missing:** allowed, after a warning listing what is missing. The client sometimes accepts a file while one paper follows.
- **Temporary pass deadline:** a chip with the days left; amber from 2 days, red when run out. Reminders: 2 days before to the site; when it has run out, urgent, to the site and the office. Once each, between 9 am and 9 pm, and none once the file is submitted.
- **After completion:** the Supervisor cannot change a completed gate pass; the office can reopen it.
- **Leaving:** the exit checklist's "Company items returned" now names the gate pass first.
- **A project whose client has no gate passes:** the section does not appear.

## Not built yet
- Reading the medical date and result from Form 32 automatically.
- A warning when attendance is marked for someone whose temporary pass has run out.
- Renewal reminders for the long-term pass, the medical and the safety induction (whether they expire is not confirmed).
- The other blank columns of the sheet: shift, OT flag, category, WC number and validity.

## Engineering
- **Migration `2026-12-gate-pass.sql`:**
  - `clients.gate_pass`; `gate_passes` (one row per person per project); `gate_pass_downloads`
  - `gate_pass_people(project)`: who needs one
  - `gate_pass_can(employee, project, need)`: the single access check. The office always; the site through its New joiners permission for its own project; a Viewer to look
  - `gate_pass_list`, `gate_pass_summary`: what the screens show
  - `gate_pass_set` (the fields, one jsonb patch), `gate_pass_doc` (a document into `employee_documents`), `gate_pass_issue`, `gate_pass_reopen`, `gate_pass_help`
  - `gate_pass_logged`: checks everyone chosen and records a download before the server builds it
  - `client_codes_assign`: now also allowed for whoever runs those people's gate passes
  - `gate_pass_reminders`: called by the day check (`/api/cron/day-watch`)
- **A Supervisor never reads the `employees` table.** The list comes from security-definer functions; the server routes check with `gate_pass_can` / `gate_pass_logged` as the signed-in user and only then use the service client.
- **Routes** (`/api/gate-pass/…`, let through for anyone who can open New joiners; the database decides the rest):
  - `upload`: stores the file, records it, reads the ESIC number from an e-Pehchan card
  - `file`: opens the temporary pass form or gate pass photo
  - `sheet`: the ImportEmployee sheet
  - `forms/[kind]`: the same handler as `/api/forms/[kind]`, with `?gp=<project>`
- **Screens:** `src/components/gatepass/GatePasses.tsx` (the list, used on New joiners and in the office overview), `GatePassOverview.tsx` (Employees).
- **Logic:** `src/lib/gatePass.ts` (`gpMissing`, `gpWarnings`, `gpState`, `gpSheetCells`); `src/lib/excel.ts` fills the sheet.
- **Tests:** `tests/db/gate-pass.test.mjs` (36 checks on the database rules), `tests/payroll/gate-pass.test.ts` (14 on the logic).
