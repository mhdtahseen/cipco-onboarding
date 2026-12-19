// Gate passes (src/lib/gatePass.ts): what a person's file is still waiting for, where they are in the cycle, the days left on the temporary pass,
// and the pass columns of the client's ImportEmployee sheet. Run with `npx tsx tests/payroll/gate-pass.test.ts`, or `npm test`.
import { gpDaysLabel, gpDocsFor, gpMissing, gpSheetCells, gpState, gpWarnings, type GpRow } from "../../src/lib/gatePass";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const blank: GpRow = { employee_id: "e", name: "A", designation: "Rigger", join_date: "2026-12-14", head_office: false, docs: [], has_esic: false, client_code: null, has_temp_form: false, hod_ok: false, ehs_ok: false,
  safety_date: null, temp_valid_to: null, medical_result: null, medical_date: null, sheet_on: null, submitted_on: null, has_pass: false, pass_no: "", pass_valid_to: null, issued_on: null, had_before: false, help_note: "", help_at: null };
const full: GpRow = { ...blank, has_temp_form: true, hod_ok: true, ehs_ok: true, safety_date: "2026-12-14", temp_valid_to: "2026-12-20", docs: ["aadhaar", "bank", "form32", "form33", "fitness_report", "pcc"], medical_result: "fit", medical_date: "2026-12-10" };

ok(gpMissing(blank).length === 11, `a new person waits for 11 things (${gpMissing(blank).length})`);
ok(gpMissing(full).length === 0 && gpState(full, "2026-12-15").key === "ready", "everything in: ready to submit");
ok(gpWarnings(full).join().includes("ESIC number") && gpMissing(full).length === 0, "no ESIC number is a note, not a blocker");
ok(gpMissing({ ...full, medical_result: "unfit" }).join() === "medical: UNFIT" && gpState({ ...full, medical_result: "unfit" }, "2026-12-15").key === "waiting", "an unfit medical holds the file");
ok(gpMissing({ ...full, docs: full.docs.filter((d) => d !== "pcc") }).join() === "Police Clearance Certificate (PCC)", "a missing document is named");
const ho = { ...blank, head_office: true, has_temp_form: true, hod_ok: true, ehs_ok: true, safety_date: "2026-12-14", docs: ["aadhaar", "bank", "pcc"] };
ok(gpMissing(ho).length === 0 && !gpDocsFor(ho).some((d) => d.key === "form32" || d.key === "esic_card") && !gpWarnings(ho).join().includes("ESIC"), "head office: no medical or ESIC documents asked for");

const st = gpState(full, "2026-12-18");
ok(st.daysLeft === 2 && !st.expired && gpDaysLabel(2) === "Temporary pass: 2 days left", "2 days left on the temporary pass");
ok(gpState(full, "2026-12-20").daysLeft === 0 && gpDaysLabel(0) === "Temporary pass runs out today", "runs out today");
ok(gpState(full, "2026-12-22").expired && gpDaysLabel(-2) === "Temporary pass ran out 2 days ago", "run out 2 days ago");
ok(gpState({ ...full, submitted_on: "2026-12-19" }, "2026-12-22").daysLeft === null && gpState({ ...full, submitted_on: "2026-12-19" }, "2026-12-22").key === "submitted", "once the file is submitted the countdown stops");
ok(gpState({ ...full, submitted_on: "2026-12-19", has_pass: true, issued_on: "2026-12-24" }, "2026-12-25").label === "Gate pass issued" && gpState({ ...blank, issued_on: "2026-12-18", had_before: true }, "2026-12-25").label === "Has a gate pass", "issued, or already had one");

const c = gpSheetCells({ ehs_ok: true, safety_date: "2026-12-14", medical_result: "fit", medical_date: "2026-12-10" });
ok(c.MedicalPassFlag === "FIT" && c.MedicalPassDate === "2026-12-10" && c.SafetyPassFlag === "CLEAR" && c.SafetyPassDate === "2026-12-14", "the sheet: FIT with its date, CLEAR with the safety date");
ok(!gpSheetCells({ ehs_ok: false, safety_date: "2026-12-14" }).SafetyPassFlag && !gpSheetCells({ ehs_ok: true }).SafetyPassFlag, "no CLEAR without both the EHS signature and the date");
ok(gpSheetCells({ medical_result: "unfit" }).MedicalPassFlag === "UNFIT" && Object.keys(gpSheetCells(undefined)).length === 0, "UNFIT is shown as it is; no gate pass, nothing filled");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
