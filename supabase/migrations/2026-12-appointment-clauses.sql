-- Seven optional clauses for the appointment letter (2026-12-23). Safe to run again: a clause already there (same key) is left as it is,
-- so wording changed later on the Clauses page is never overwritten. All are off by default: tick them on the letter.
-- {{employment_type}} is filled from the Employment card (Regular / On-call), src/lib/clauses.ts buildVars.

insert into public.clauses (letter_type, key, title, body, is_core, default_on, rules, sort_order, active) values
('appointment', 'nature_of_employment', 'Nature of Employment',
'- **Type:** {{employment_type}}.
- **Project-linked:** Your deployment at {{site_location}} is linked to the company''s contract with its client at that site. When that contract or your part of the work ends, the company may transfer you to another site or, if no suitable work is available, end your employment by giving the notice set out under Termination.
- **On-call employees** are paid only for the days worked during each visit to site. Between visits they are not on the attendance or the payroll, but remain on the company''s rolls.',
 false, false, '{}'::jsonb, 15, true),

('appointment', 'hours_overtime_holidays', 'Hours of Work, Overtime and Holidays',
'- **Hours:** Normal working hours are nine (9) hours a day, including breaks, as per the schedule of the assigned site, with one weekly off.
- **Extended hours:** Work beyond normal hours must be approved in advance by the Site Engineer, and is paid at overtime rates as per applicable law.
- **Holidays:** Declared holidays are paid. Work on a declared holiday is paid at double the day''s wage.
- **Weekly off worked:** Work on the weekly off is compensated by a compensatory day off, to be taken within thirty (30) days, or, at the company''s discretion, paid at double the day''s wage.',
 false, false, '{}'::jsonb, 45, true),

('appointment', 'leave', 'Leave',
'- **Entitlement:** One and a half (1.5) days of paid leave are credited at the start of each month, usable from that month. In the month of joining or leaving, the credit is in proportion to the days of service.
- **Use:** Absences are adjusted against the leave balance automatically. Absence beyond the balance, or without approval, is Loss of Pay (LOP) at the daily wage.
- **Carry forward:** Up to thirty (30) days carry into the next year. The rest lapses on 31 December.
- **At exit:** Unused leave is paid in the full and final settlement, at monthly gross ÷ 30 a day, except where employment ends by absconding.',
 false, false, '{}'::jsonb, 46, true),

('appointment', 'safety_ppe', 'Safety, PPE and Site Rules',
'- **Client requirements:** You must complete the client''s safety induction, medical fitness and gate pass before starting work, and follow all site safety rules.
- **PPE:** PPE issued to you (helmet, safety shoes, reflective jacket, gloves, harness and others) is recorded against your name. It must be worn at all times on site and returned when replaced or when you leave.
- **Alcohol and drugs:** Reporting to work under the influence of alcohol or drugs is prohibited.
- **Breaches:** Breaking safety rules may lead to disciplinary action, up to immediate termination.',
 false, false, '{}'::jsonb, 52, true),

('appointment', 'conduct_absence', 'Conduct, Discipline and Absence',
'- **Rules:** You will follow the company''s rules and the client''s site rules as in force from time to time.
- **Misconduct:** This includes theft, fraud, fighting, drunkenness, wilful damage, insubordination, false records or attendance, and harassment of any kind, including sexual harassment. Misconduct may lead to warning, suspension or dismissal.
- **Unauthorised absence:** If you are absent for three (3) consecutive working days without prior notice or permission, the company will send you a notice to report back. If you do not report, a final notice will follow. If you still do not report by the date given, you will be treated as having **left the service voluntarily (absconded)**, from the first day of absence.',
 false, false, '{}'::jsonb, 54, true),

('appointment', 'documents_verification', 'Documents and Verification',
'Your appointment is subject to the Aadhaar, PAN, bank details, UAN (if any), medical fitness (Form 32 & 33) and Police Clearance Certificate (PCC) you have submitted being genuine. Any false information or misrepresentation, found at any time, will result in termination of employment.',
 false, false, '{}'::jsonb, 56, true),

('appointment', 'termination_exit_fnf', 'Termination, Exit and Full & Final Settlement',
'- **During probation:** The company may end your employment at any time without giving a reason. You may resign by giving thirty (30) days'' written notice or basic salary in lieu.
- **After confirmation:** Either party may end the employment by giving thirty (30) days'' written notice or basic salary in lieu.
- **Misconduct:** Employment may be ended immediately for gross misconduct, as set out under Conduct.
- **At exit:** You must return your ID card, PPE, tools and any company property.
- **Full and final settlement:** This will be paid within two (2) working days of your last working day. It includes salary due, unused leave and other dues, less any recoveries.',
 false, false, '{}'::jsonb, 62, true)
on conflict (letter_type, key) do nothing;
