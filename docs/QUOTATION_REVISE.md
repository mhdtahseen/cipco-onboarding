# Changing an issued quotation: revise or rework

## The idea

An issued quotation is locked. Until now the only way to change one was **Duplicate**, which made a new quotation with a new number and no link to the old one. There are two different things to tell a client, so there are now two ways:

| | **Revise** | **Rework as a new quotation** |
|---|---|---|
| For | Small changes: a rate, a quantity, a term | The whole offer redone |
| Reference number | **The same**, printed as "… Rev. 1", "Rev. 2"… | **A new one** when issued |
| What the client sees | The same quotation, revised | A new quotation that says it supersedes the old one, which stands withdrawn |
| The earlier version | Kept, and can be put back | Stays on record as it is, marked "Superseded by …" |

**Duplicate** is still there for a plain copy (another client or job): it refers to nothing.

## How to use it

### Revise (same number)

1. Open the issued quotation → **Revise (same number)…** and say what is changing.
2. It becomes a draft again under the same number. A banner says which revision it will be.
3. Make the changes → **Issue**. It goes out as "CIPCO/OPS/QTN/2026/0106 Rev. 1". No new number is taken.
4. **Discard this revision** (instead of issuing) puts back the version that was issued, exactly as it was.

The quotation lists each revision: the date, which version was revised, and the reason. **View that version** on a row opens that version as a PDF, exactly as it was issued then, so you always have what the client was sent before. A preview or Word file made while revising prints "Rev. 1 (draft)".

### Rework as a new quotation

1. Open the issued quotation → **Rework as a new quotation…**.
2. A new draft opens with the same content. Change whatever is needed.
3. **Issue**: it gets the next reference number. Under the address it prints "This quotation supersedes our quotation CIPCO/OPS/QTN/2026/0105 dated October 22, 2026, which stands withdrawn."
4. The old quotation shows **Superseded by …** with a link, and the new one links back.

### What cannot be done

- A quotation with a reference number cannot be deleted (a revision in progress is discarded instead), and its number cannot be changed.
- An issued quotation cannot be turned back into a draft except through Revise.

## Engineering

- `supabase/migrations/2026-12-quotation-revise.sql`
  - `quotations.revision` (0 as first issued), `supersedes_id`, and `supersedes_ref` / `supersedes_date` (the old reference and date as printed, so the line never changes if the old quotation does).
  - `quotation_revisions`: `quotation_id`, `revision`, `snapshot` (the whole quotation as issued), `reason`, `revised_by`, `revised_at`. Read by the office, written only by the functions.
  - `quotation_reopen(p_id, p_reason)`: office only, issued only; keeps the snapshot, sets the status to draft and the revision up by one.
  - `quotation_restore(p_id)`: for a revision in progress; copies the snapshot back, sets it issued at the earlier revision, removes the snapshot.
  - Trigger `quotation_guard`: no delete and no renumbering once there is a reference number; the revision moves only through the functions; issued → draft only through `quotation_reopen`.
- `/api/quotations/issue` already kept a reference set on a draft, so a revised quotation is issued under its own number without change there.
- `/api/quotations/[id]/pdf?rev=<n>`: an earlier version, built from its snapshot in `quotation_revisions` (0 = as first issued). The office's read rule on that table applies.
- `src/lib/quote.ts` `quoteRef`: the reference as printed (number, "Rev. n", "(draft)" for a revision in progress). Used by the PDF, Word and preview routes.
- `src/lib/pdf/quotation.ts`, `src/lib/docx/quotation.ts`: the "supersedes" line.
- `src/components/QuoteEditor.tsx`: Revise, Discard this revision, Rework, the banners, the history, "Superseded by". The list (`src/app/quotations/page.tsx`) shows "Rev. n" and "(being revised)".
- Test: `tests/db/quotation-revise.test.mjs` (18).

## Cases covered

- Revise: same number, revision up, issued version kept with the reason; edited and issued again; revised twice keeps both versions.
- Discard: the issued version returns whole, and the snapshot is removed.
- Guards: no delete or renumbering with a reference; the revision cannot be typed; a draft or a non-office role cannot revise.
- Rework: a new draft without a number that points at what it supersedes; deletable while it has no number.
- Before the migration: Revise and Rework say the migration is needed; everything else works as before.

## Not done

- A quotation already won (a work order made from it) can still be revised or reworked; the work order is not changed by it.
- An earlier version opens as a PDF only (no Word copy of it).
- The revised PDF does not mark what changed.
- Not tried in the browser yet.
