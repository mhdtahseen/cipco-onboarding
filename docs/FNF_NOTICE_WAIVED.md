# F&F: notice not served, recovery waived

## Idea
The appointment letter asks for one month's notice, or salary in lieu of it. When someone leaves without serving it for a genuine reason (medical grounds, or as an exception), the company may decide not to recover that month's salary. They are still paid what they earned. The full and final settlement must keep a record that the clause applied and was waived.

## Engineering
- `src/components/employees/ExitLetters.tsx`: **+ Notice waived** button in the settlement lines (shown for every exit except a termination, which has its own notice pay).
- It adds a **₹0 line**: "Salary in lieu of the one month's notice not served under the appointment letter (₹X/-): not recovered; waived by management as an exception [reason]." ₹X is prefilled from `noticePay()` (monthly gross, or daily rate × days a month) and can be edited.
- It also adds a sentence before the closing paragraph: "The one month's notice required under your appointment letter was not served. As an exception, the management has decided not to recover salary in lieu of notice from you [reason], and your salary earned up to your last working day is paid in full."
- One per settlement: adding it again replaces both the line and the sentence.
- The net does not change. `fnf_sync_payroll` skips ₹0 lines, so nothing goes into the payroll. No migration.

## How to use
1. Employee → Exit tab → letters → **Full and final settlement**.
2. Click **+ Notice waived**. Check the one-month amount, add a reason if any (e.g. "on medical grounds"), then **Add line**.
3. Preview and issue as usual. Salary is paid to the account on file through the payroll.

## Cases covered
- Resigned / contract end / absconded-but-allowed: button shown. Termination: hidden (it uses pay in lieu of notice instead).
- No salary set: amount left blank, line written without the figure.
- Reason left blank: the line and sentence just say "as an exception".
