# On-call people and visits

## The idea
Some people come to a site to fix a problem, stay a few days or weeks, go home, and may be called back. Offboarding them each time complicates the client's compliance records. Leaving them on the rolls as usual fills the attendance sheet with blank days and pays them wrongly.

So an onboarded person has one of two kinds of employment:
- **Regular:** on the site's attendance every day from joining. Everyone before this was built is Regular.
- **On-call:** onboarded, but on site only for **visits**. Attendance, meals and pay count the days of a visit and nothing in between.

An on-call person keeps their original joining date and is never marked as left. They stay under Onboarded, not Offboarded, and the compliance pack does not list them as a left workman.

## How to use
Only Admin and Operations can do any of this. It is on the employee's page, Details tab, in the **Employment** card.

### Change someone to On-call
1. Press "Change to On-call…".
2. Choose "Still on site", or "Already gone" with their last working day.
3. Their time so far becomes their first visit: working from their joining date, with the arrival date already on record.

### Call them back
1. Press "Start a visit".
2. Choose the project and enter the dates:

| Date | Meaning |
|---|---|
| Arrived on site | Meals from this day. Optional; blank means the first working day |
| First working day | Attendance and pay from this day |
| Last working day | Leave blank while they are still here |
| Left the site on | Meals until this day. Optional; blank means the last working day |

A visit can be planned up to 60 days ahead.

### End a visit
Press "End the visit" and enter the last working day.

### Pay them
- **With the payroll (the default):** do nothing. They are in that month's payroll for the days they worked.
- **Pay now:** on an ended visit, press "Pay now". It shows what the month's payroll would pay them as things stand. Pay it, attach the proof and record it. The payment is kept on the visit, not in Advances. The month's payroll still shows their full line and deducts the amount, so it is not paid twice.

### Find them
Employees → Onboarded has a filter: Everyone, Regular, On-call · on site, On-call · off site. On-call people carry a tag in the list.

## What an on-call person gets
| | Regular | On-call |
|---|---|---|
| Attendance sheet | Every day from joining | Only during a visit |
| Paid days | Days worked, weekly offs, holidays | Only days marked present or half |
| Weekly off or holiday inside a visit | Paid | Unpaid |
| A weekly off or holiday they work | Overtime by the rules | One normal day; overtime only if the Admin decides it (Payroll → Overtime) |
| The 20th rule | Applies | Does not apply |
| Leave and comp-off | Yes | No |
| PF, ESI, PT | On the month's pay | On the month's pay; nothing in a month with no visit |

Pay is the monthly salary ÷ the days in the month × the paid days, as for everyone else. Daily-wage people are paid their rate for each day worked.

## Cases covered
- **Arriving before working, leaving after:** on the arrival and leaving days only meals can be marked, as for new joiners.
- **Between visits:** not on any attendance sheet, no reminders, no catch-up, not in the payroll, not on the gate pass list.
- **Their posting:** follows the visits by itself. It is the visit's project while they are on site and nothing in between. It cannot be set by hand from the Details form or "Assign project". A visit that starts or ends today is picked up by the 5-minute job.
- **Two visits in a month:** both are paid in that month's payroll.
- **A visit across two months:** each month's payroll pays its own days. "Pay now" covers the month the visit ended in; earlier days are in the earlier month's payroll.
- **Days not marked inside a visit:** block the payroll, as for anyone.
- **Advances:** the whole amount still owed is recovered in a month where no visit carries on; an instalment while one does.
- **Expected salary:** an open visit is assumed to run to the month end.
- **Changing a visit's dates:** refused if attendance or meals are already marked outside the new dates, and once its pay is recorded.
- **Removing a visit payment:** Admin only, and not after that month's payroll is approved.
- **Back to Regular:** only while on site and only if they have had a single visit, because a Regular person cannot have gaps.
- **Stopping for good:** offboard them as usual when you will not call them again.

## Limits
- **Gap days on the month view.** In a month with two visits the attendance sheet's month view shows the days between them as open. Marking them is refused.
- **Salary revision arrears** are not worked out for on-call people. Pay a difference as an adjustment.
- **Accommodation:** rooms are not assigned to named people in the app, so ending a visit frees nothing by itself.

## Engineering
- **Migration `2026-12-on-call.sql`:**
  - `employees.engagement` ('regular' | 'on_call'); `employee_visits`
  - `visit_on_site`, `visit_on_duty`: the two questions everything asks
  - `visits_sync` and its triggers: the posting follows the visits; `employees_oncall_posting` stops it being set by hand
  - `oncall_convert`, `oncall_revert`, `visit_save`, `visit_delete`, `visit_pay`, `visit_pay_void`
  - patched, from the definitions running on live: `attendance_roster`, `attendance_guard`, `day_readiness_core`, `leave_eligible_on`, `offday_list`, `offday_decide`
- **Payroll (`src/lib/payroll.ts`):** `isOnCall`, `visitDays`; `treatment` returns `off_site` for a month with no visit day; `computeLine` counts only visit days, treats holidays as unpaid offs, pays overtime only on decided days and deducts `visitPaid`; `expectedLine` has its own branch.
- **Data (`src/lib/payrollData.ts`):** loads the project's visits, adds on-call people with a visit in the window, attaches `visits` and this month's `visitPaid`.
- **Screens:** `src/components/employees/VisitsCard.tsx`; the tag and filter in `EmployeeList.tsx` / `EmployeeTable.tsx`.
- **Tests:** `tests/db/on-call.test.mjs` (46 checks), `tests/payroll/on-call.test.ts` (21).
