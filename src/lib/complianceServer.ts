import type { SupabaseClient } from "@supabase/supabase-js";
import type { FnfPaid } from "./pdf/fnf";
import { companyData } from "./companyServer";
import { PF_REGISTERED } from "./company";
import { esiOfLine } from "./payroll";
import { bonusRows, type BonusRow } from "./bonusStatement";
/** "2026-10-01" → "2026-11" (the month after, as YYYY-MM) */
const addMonthIso = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
import { PF_HIDDEN_MONTHS, defaultPeriod, itemStates, missingOf, monthEndOf, monthOf, monthsOf, type Facts, type FileItem, type ItemState } from "./compliance";
import { EXIT_TYPE, type Exit, type ExitType } from "./offboarding";
import { fillEmpNo, showCompanyPt } from "./companyPt";
import type { Employee, LetterRow } from "./types";

// Server only: everything a bill's compliance pack is made from, read with the signed-in Admin's own access (payroll and invoices are Admin only).

export type Pack = { id: string; invoice_id: string; project_id: string; from_month: string | null; to_month: string | null; na: Record<string, string>; complete: boolean; missing: string[]; override_reason: string | null; override_at: string | null };
export type PackFile = { id: string; item: FileItem; month: string | null; path: string; name: string; created_at: string };
export type PLine = { id: string; run_id: string; employee_id: string; kind: "salaried" | "daily"; days_in_month: number; paid_days: number; lop_days: number; gross: number; deductions: number; net: number; pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; pt: number; er_total: number; pay_mode: string; held: boolean; items: { kind: "earning" | "deduction"; label: string; amount: number; note?: string }[]; snapshot: Record<string, any>; pay_month: string };
export type Leaver = { employee: Employee; lastDay: string; reason: string; exitId: string | null; settlement: LetterRow | null; fnf: FnfPaid | null; notices: LetterRow[] };   // fnf: the settlement as paid, with its proof (2026-12-fnf-payment.sql)
export type PackData = {
  invoice: { id: string; invoice_no: string | null; bill_no: number; invoice_date: string; status: string; project_id: string; client_id: string };
  project: { id: string; name: string; location: string | null }; client: string | null;
  pack: Pack; months: string[]; windowFrom: string | null; windowTo: string | null;
  runs: { id: string; pay_month: string; status: string }[]; lines: PLine[];
  people: Employee[];                                    // the Employees Register, in order: Sr. No. = index + 1
  holidays?: string[];
  gatePass?: Record<string, string>;   // each person's gate pass number on this project, where it is recorded (2026-12-gate-pass.sql): Form 14, column 2
  clientCodes?: Record<string, string> | null;   // the client's own employee code per person (2026-12-client-codes.sql); null when the client does not number our people
  leave?: Record<string, number>;   // "<employee>|<date>": how much of an absent day leave paid (2026-12-leave.sql): L, or ½L   // holiday dates on this project in the window (2026-12-holidays.sql): an unmarked day shows H
  attendance: { employee_id: string; work_date: string; status: string | null; breakfast_vendor_id?: string | null; lunch_vendor_id?: string | null; dinner_vendor_id?: string | null }[];
  leavers: Leaver[]; exitOf: Record<string, { lastDay: string; reason: string }>;
  advances: { id: string; employee_id: string; amount: number; given_on: string; instalment: number; note: string }[];
  recoveries: { advance_id: string; amount: number; pay_month: string }[];
  payments: { line_id: string; amount: number; mode: string; paid_on: string; reference: string }[];
  statutory: { id: string; kind: string; pay_month: string; amount: number; paid_on: string; challan_no: string; proof_path: string | null; files: { kind: string; path: string; name: string }[] }[];   // files: the challan, receipt and ECR attached in Payroll → Statutory (2026-12-statutory-files.sql)
  files: PackFile[]; pfRegistered: boolean; onRolls: number; ptCompanyMonths: string[];
  linesAll?: PLine[];   // in a month's view: the payroll lines of all the pack's months
  bonusAll?: BonusRow[];   // in a month's view: the bonus lines of all the pack's months (Form I puts a joining month's bonus on the line that paid those days)
  bonus?: BonusRow[];   // the statutory bonus lines of these wage months (2026-12-bonus.sql; none before it)
};

const n = (x: unknown) => Number(x) || 0;
/** Reads every row of a query, a thousand at a time (the API returns at most a thousand per request) */
async function all<T>(make: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; ; at += 1000) { const { data, error } = await make(at, at + 999); if (error) throw new Error(error.message); const rows = (data || []) as T[]; out.push(...rows); if (rows.length < 1000) return out; }
}
const chunks = <T,>(xs: T[], size = 150) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, i * size + size));

/** A line as the pack shows it with its PF left out (see PF_HIDDEN_MONTHS): no PF deduction, earnings lowered by the same amount, the same net. */
export function hidePf(l: PLine) {
  const pf = l.pf_emp; let left = pf;
  const items = l.items.filter((i) => !(i.kind === "deduction" && /^Provident fund/.test(i.label))).map((i) => ({ ...i }));
  for (const re of [/^Special allowance/, /^House rent allowance/, /^Basic salary/, /^Daily wages/]) {
    for (const i of items) { if (!left || i.kind !== "earning" || !re.test(i.label)) continue; const cut = Math.min(Number(i.amount), left); i.amount = Math.round((Number(i.amount) - cut) * 100) / 100; left = Math.round((left - cut) * 100) / 100; }
  }
  const taken = pf - left;   // all of it, unless the earnings were smaller than the PF
  l.items = items.filter((i) => !(i.kind === "earning" && Number(i.amount) === 0 && /^(Special allowance|House rent allowance)/.test(i.label)));
  l.gross = Math.round((l.gross - taken) * 100) / 100; l.deductions = Math.round((l.deductions - pf) * 100) / 100; l.net = Math.round((l.gross - l.deductions) * 100) / 100;
  l.er_total = Math.max(0, Math.round((l.er_total - l.pf_er - l.pf_admin) * 100) / 100); l.pf_emp = 0; l.pf_er = 0; l.pf_admin = 0;
}

/** The bill's pack, made with the default months the first time it is opened. Null when the bill has no project (no people to report). */
export async function ensurePack(sb: SupabaseClient, invoiceId: string): Promise<{ invoice: PackData["invoice"] | null; pack: Pack | null; error?: string }> {
  const { data: inv, error } = await sb.from("invoices").select("id,invoice_no,bill_no,invoice_date,status,project_id,client_id").eq("id", invoiceId).maybeSingle();
  if (error) return { invoice: null, pack: null, error: error.message };
  if (!inv) return { invoice: null, pack: null, error: "Invoice not found." };
  if (!inv.project_id) return { invoice: inv as any, pack: null };
  const { data: got, error: e2 } = await sb.from("compliance_packs").select("*").eq("invoice_id", invoiceId).maybeSingle();
  if (e2) return { invoice: inv as any, pack: null, error: /compliance_packs/.test(e2.message) ? "The compliance pack tables are not in the database yet (2026-12-compliance-pack.sql)." : e2.message };
  if (got) return { invoice: inv as any, pack: got as Pack };
  // the months: after the project's last pack on a bill that is not cancelled, up to the month before this bill
  const { data: others } = await sb.from("compliance_packs").select("to_month, invoices!inner(status, invoice_date)").eq("project_id", inv.project_id).neq("invoice_id", invoiceId);
  const prevTo = ((others || []) as any[]).filter((p) => p.invoices?.status !== "cancelled" && p.to_month && p.invoices?.invoice_date <= inv.invoice_date).map((p) => p.to_month as string).sort().pop() ?? null;
  let first: string | null = null;
  if (!prevTo) {
    const [{ data: r }, { data: a }] = await Promise.all([
      sb.from("payroll_runs").select("pay_month").eq("project_id", inv.project_id).order("pay_month").limit(1),
      sb.from("attendance").select("work_date").eq("project_id", inv.project_id).order("work_date").limit(1),
    ]);
    first = [r?.[0]?.pay_month, a?.[0]?.work_date].filter(Boolean).map((x) => monthOf(x as string)).sort()[0] ?? null;
  }
  const p = defaultPeriod(inv.invoice_date, prevTo, first);
  const { data: made, error: e3 } = await sb.from("compliance_packs").insert({ invoice_id: invoiceId, project_id: inv.project_id, from_month: p?.from ?? null, to_month: p?.to ?? null }).select("*").single();
  if (e3) return { invoice: inv as any, pack: null, error: e3.message };
  return { invoice: inv as any, pack: made as Pack };
}

/** The pack's files: its own (the undertaking and the like), and the payment proofs of its project for the months it covers. A payment proof is uploaded
 *  once for a project and month and used by every bill covering it (2026-12-payment-proof-shared.sql); before that migration, only the pack's own files. */
async function packFiles(sb: SupabaseClient, packId: string, projectId: string, months: string[]) {
  const cols = "id,item,month,path,name,created_at";
  const shared = await sb.from("compliance_files").select(`${cols},pack_id,project_id`).or(`pack_id.eq.${packId},and(pack_id.is.null,project_id.eq.${projectId},item.eq.payment_proof)`).order("created_at");
  if (shared.error) return sb.from("compliance_files").select(cols).eq("pack_id", packId).order("created_at");
  return { ...shared, data: (shared.data || []).filter((f: { pack_id: string | null; month: string | null }) => f.pack_id === packId || (!!f.month && months.includes(String(f.month)))) };
}

export async function gather(sb: SupabaseClient, invoice: PackData["invoice"], pack: Pack): Promise<PackData> {
  const months = monthsOf(pack.from_month, pack.to_month);
  const windowFrom = months[0] ?? null, windowTo = months.length ? monthEndOf(months[months.length - 1]) : null;
  const pid = invoice.project_id;
  const [{ data: proj }, { data: runs }, filesRes, company, { data: cl }] = await Promise.all([
    sb.from("projects").select("id,name,location").eq("id", pid).single(),
    months.length ? sb.from("payroll_runs").select("id,pay_month,status").eq("project_id", pid).in("pay_month", months) : Promise.resolve({ data: [] as any[] }),
    packFiles(sb, pack.id, pid, months),
    companyData(),
    sb.from("clients").select("name").eq("id", invoice.client_id).maybeSingle(),
  ]);
  const runList = ((runs || []) as any[]).map((r) => ({ id: r.id, pay_month: String(r.pay_month), status: r.status }));
  const approved = runList.filter((r) => r.status === "approved");
  const monthOfRun = Object.fromEntries(approved.map((r) => [r.id, r.pay_month]));
  const lines: PLine[] = approved.length ? (await all<any>((a, b) => sb.from("payroll_lines").select("*").in("run_id", approved.map((r) => r.id)).order("id").range(a, b)))
    .map((l) => ({ ...l, ...Object.fromEntries(["days_in_month", "paid_days", "lop_days", "gross", "deductions", "net", "pf_emp", "pf_er", "pf_admin", "esi_emp", "esi_er", "pt", "er_total"].map((k) => [k, n(l[k])])), pay_month: monthOfRun[l.run_id] })) : [];
  lines.forEach((l) => { if (PF_HIDDEN_MONTHS.includes(l.pay_month) && l.pf_emp > 0) hidePf(l); });
  // PT the company paid is noted under the net pay on the slips, with no deduction (src/lib/companyPt.ts)
  { const { data: pc } = approved.length ? await sb.from("payroll_pt_company").select("employee_id, pay_month, amount").eq("project_id", pid).in("pay_month", approved.map((r) => r.pay_month)) : { data: [] };
    const pcs = (pc || []) as { employee_id: string; pay_month: string; amount: number }[];
    lines.forEach((l, i) => { const a = pcs.filter((x) => x.employee_id === l.employee_id && String(x.pay_month) === l.pay_month).reduce((s, x) => s + Number(x.amount), 0); if (a) lines[i] = showCompanyPt(l, a); }); }
  const hq = windowFrom && windowTo ? await sb.from("holidays").select("on_date").gte("on_date", windowFrom).lte("on_date", windowTo).or(`project_id.is.null,project_id.eq.${pid}`) : null;
  const holidays = [...new Set(((hq && !hq.error ? hq.data : []) || []).map((h: { on_date: string }) => h.on_date))];
  const attendance = windowFrom && windowTo ? await all<any>((a, b) => sb.from("attendance").select("employee_id,work_date,status,breakfast_vendor_id,lunch_vendor_id,dinner_vendor_id").eq("project_id", pid).gte("work_date", windowFrom).lte("work_date", windowTo).order("work_date").order("employee_id").range(a, b)) : [];

  // the register: everyone paid in these months or marked on the project's attendance
  const ids = [...new Set([...lines.map((l) => l.employee_id), ...attendance.map((r) => r.employee_id)])];
  const people: Employee[] = [];
  for (const c of chunks(ids)) { const { data } = await sb.from("employees").select("*").in("id", c); people.push(...((data || []) as Employee[])); }
  people.sort((a, b) => String(a.join_date || "9999").localeCompare(String(b.join_date || "9999")) || String(a.emp_no || "").localeCompare(String(b.emp_no || ""), undefined, { numeric: true }) || a.full_name.localeCompare(b.full_name));

  // the client's own employee codes (JSL: CIPCO017…), used on its registers instead of our CIP-EMP numbers; null when this client does not number our people
  let clientCodes: Record<string, string> | null = null;
  { const { data: cp, error: ce } = await sb.from("clients").select("emp_code_prefix").eq("id", invoice.client_id).maybeSingle();
    const { data: kc, error: ke } = ce ? { data: null, error: ce } : await sb.from("employee_client_codes").select("employee_id, code").eq("client_id", invoice.client_id).in("employee_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    const rows = (kc || []) as { employee_id: string; code: string }[];
    if (!ce && !ke && ((cp as { emp_code_prefix: string | null } | null)?.emp_code_prefix || rows.length)) { clientCodes = {}; rows.forEach((r) => (clientCodes![r.employee_id] = r.code)); } }
  // leave: the absent days leave paid show L / ½L on the register (empty before 2026-12-leave.sql)
  const gatePass: Record<string, string> = {};
  { const { data, error } = await sb.from("gate_passes").select("employee_id, pass_no").eq("project_id", pid); if (!error) ((data || []) as { employee_id: string; pass_no: string | null }[]).forEach((g) => { if (g.pass_no && String(g.pass_no).trim()) gatePass[g.employee_id] = String(g.pass_no).trim(); }); }
  const leave: Record<string, number> = {};
  if (windowFrom && windowTo) for (const c of chunks(ids)) { const { data, error } = await sb.rpc("leave_days", { p_employees: c, p_from: windowFrom, p_to: windowTo });
    if (!error) ((data || []) as { employee_id: string; on_date: string; covered: number; co?: number }[]).forEach((r) => { if (Number(r.covered) > 0) leave[`${r.employee_id}|${r.on_date}`] = Number(r.co ?? 0) > 0 ? -Number(r.covered) : Number(r.covered); }); }   // negative: comp-off
  // who left in these months: their exit (or the last working day on their record), with the full and final settlement letter when one was issued
  const exits: Exit[] = [];
  for (const c of chunks(ids)) { const { data } = await sb.from("employee_exits").select("*").in("employee_id", c).neq("status", "cancelled"); exits.push(...((data || []) as Exit[])); }
  const exitOf: PackData["exitOf"] = {};
  people.forEach((e) => {
    const x = exits.filter((y) => y.employee_id === e.id).sort((p, q) => q.last_day.localeCompare(p.last_day))[0];
    const day = x?.last_day ?? e.left_on ?? null; if (!day || (windowTo && day > windowTo)) return;
    exitOf[e.id] = { lastDay: day, reason: x ? [EXIT_TYPE[x.exit_type as ExitType] ?? x.exit_type, x.reason].filter(Boolean).join(": ") : "Left" };
  });
  const leftIds = people.filter((e) => exitOf[e.id] && windowFrom && exitOf[e.id].lastDay >= windowFrom).map((e) => e.id);
  const letters: LetterRow[] = [];
  for (const c of chunks(leftIds)) { const { data } = await sb.from("letters").select("*").eq("kind", "settlement").in("employee_id", c).order("issued_on", { ascending: false }); letters.push(...((data || []) as LetterRow[])); }
  // the notices for unauthorised absence sent to someone who left without notice (absconding): they go in the pack before the settlement, oldest first
  const absNotices: LetterRow[] = [];
  for (const c of chunks(leftIds)) { const { data } = await sb.from("letters").select("*").eq("kind", "absconding_notice").in("employee_id", c).order("issued_on").order("ref_no"); absNotices.push(...((data || []) as LetterRow[])); }
  const paidX: (FnfPaid & { exit_id: string; letter_id: string | null })[] = [];
  for (const c of chunks(leftIds)) { const { data, error } = await sb.from("exit_settlements").select("exit_id,letter_id,amount,mode,paid_on,reference,proof_path,ack_path").in("employee_id", c).is("voided_at", null); if (!error) paidX.push(...((data || []) as typeof paidX)); }
  const leavers: Leaver[] = leftIds.map((id) => {
    const e = people.find((p) => p.id === id)!; const x = exits.filter((y) => y.employee_id === id).sort((p, q) => q.last_day.localeCompare(p.last_day))[0];
    const fnf = x ? paidX.find((p) => p.exit_id === x.id) ?? null : null;
    const settlement = (fnf?.letter_id ? letters.find((l) => l.id === fnf.letter_id) : null) ?? letters.find((l) => l.employee_id === id && (!x || !l.exit_id || l.exit_id === x.id)) ?? null;
    return { employee: e, lastDay: exitOf[id].lastDay, reason: exitOf[id].reason, exitId: x?.id ?? null, settlement, fnf, notices: absNotices.filter((l) => l.employee_id === id && (!x || !l.exit_id || l.exit_id === x.id)) };
  }).sort((a, b) => a.lastDay.localeCompare(b.lastDay));

  // advances on this project and what payroll recovered (in every month, so the balance is right)
  const advances = ids.length ? (await all<any>((a, b) => sb.from("employee_advances").select("id,employee_id,amount,given_on,instalment,note").eq("project_id", pid).is("voided_at", null).lte("given_on", windowTo ?? "9999-12-31").order("given_on").range(a, b)))
    .filter((x) => ids.includes(x.employee_id)).map((x) => ({ ...x, amount: n(x.amount), instalment: n(x.instalment) })) : [];
  const recs: { advance_id: string; amount: number; run_id: string }[] = [];
  for (const c of chunks(advances.map((x) => x.id))) { const { data } = await sb.from("advance_recoveries").select("advance_id,amount,run_id").in("advance_id", c); recs.push(...((data || []) as any[])); }
  const recRuns: Record<string, string> = {};
  for (const c of chunks([...new Set(recs.map((r) => r.run_id))])) { const { data } = await sb.from("payroll_runs").select("id,pay_month").in("id", c); (data || []).forEach((r: any) => { recRuns[r.id] = String(r.pay_month); }); }
  const recoveries = recs.map((r) => ({ advance_id: r.advance_id, amount: n(r.amount), pay_month: recRuns[r.run_id] ?? "" }));

  const payments = approved.length ? (await all<any>((a, b) => sb.from("payroll_payments").select("line_id,amount,mode,paid_on,reference").in("run_id", approved.map((r) => r.id)).is("voided_at", null).order("paid_on").range(a, b))).map((p) => ({ ...p, amount: n(p.amount) })) : [];
  const { data: st } = months.length ? await sb.from("statutory_payments").select("id,kind,pay_month,amount,paid_on,challan_no,proof_path").eq("project_id", pid).in("pay_month", months).is("voided_at", null).order("paid_on") : { data: [] };
  const stIds = ((st || []) as { id: string }[]).map((x) => x.id);
  const statFiles = stIds.length ? ((await sb.from("statutory_payment_files").select("payment_id,kind,path,name").in("payment_id", stIds).order("created_at")).data || []) as { payment_id: string; kind: string; path: string; name: string }[] : [];   // none before the migration

  const { data: ptc } = months.length ? await sb.from("payroll_pt_company").select("pay_month").eq("project_id", pid).in("pay_month", months) : { data: [] };
  const ptCompanyMonths = [...new Set(((ptc || []) as { pay_month: string }[]).map((r) => String(r.pay_month)))];
  // employees on rolls (all projects) in the last month, for the PF exemption note
  let onRolls = 0;
  if (pack.to_month) {
    const { data: rr } = await sb.from("payroll_runs").select("id").eq("pay_month", pack.to_month).eq("status", "approved");
    const rids = (rr || []).map((r: any) => r.id);
    if (rids.length) onRolls = new Set((await all<any>((a, b) => sb.from("payroll_lines").select("employee_id").in("run_id", rids).order("id").range(a, b))).map((l) => l.employee_id)).size;
  }
  const bonus = months.length ? (await bonusRows(sb, months.map((m) => m.slice(0, 7)), pid)).rows : [];
  return {
    bonus, invoice, project: proj as PackData["project"], client: (cl as { name: string } | null)?.name ?? null, pack, months, windowFrom, windowTo, runs: runList, lines, people, attendance, holidays, leave, gatePass, clientCodes, leavers, exitOf, advances, recoveries, payments,
    statutory: ((st || []) as any[]).map((s) => { const fs = statFiles.filter((f) => f.payment_id === s.id).map((f) => ({ kind: f.kind, path: f.path, name: f.name }));   // before the files table: the one proof on the payment
      return { ...s, pay_month: String(s.pay_month), amount: n(s.amount), files: fs.length || !s.proof_path ? fs : [{ kind: "other", path: s.proof_path, name: "Proof of payment" }] }; }), files: (filesRes.data || []) as PackFile[],
    pfRegistered: (company.pfStatus || "").trim() === PF_REGISTERED, onRolls, ptCompanyMonths,
  };
}

export function factsOf(d: PackData): Facts {
  const ptDeducted = [...new Set([...d.lines.filter((l) => l.pt > 0).map((l) => l.pay_month), ...d.ptCompanyMonths])];   // PT owed that month: deducted, or paid by the company
  const proof = (k: string) => [...new Set(d.statutory.filter((s) => s.kind === k && s.files.length).map((s) => s.pay_month))];
  return { months: d.months, approved: d.runs.filter((r) => r.status === "approved").map((r) => r.pay_month), files: d.files.map((f) => ({ item: f.item, month: f.month })), ptDeducted, ptProof: proof("pt"), pfProof: proof("pf"), esiDue: [...new Set(d.lines.filter((l) => esiOfLine(l as any).covered).map((l) => l.pay_month))], esiProof: proof("esi"), bonusMonths: [...new Set((d.bonus || []).map((b) => `${b.wage_month}-01`))], bonusOpen: (d.bonus || []).filter((b) => !b.paid_on || (!b.proof_path && !b.with_salary)).map(   /* paid with the salary: its proof is the salary payment proof */(b) => `${b.name} (${new Date(b.wage_month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" })}${b.paid_on ? ", no proof" : ""})`), lateSalary: d.months.filter((m) => { const by = `${addMonthIso(m)}-07`; return d.lines.some((l) => l.pay_month === m && l.net > 0.5 && d.payments.filter((p) => p.line_id === l.id && p.paid_on <= by).reduce((t, p) => t + p.amount, 0) + 0.5 < l.net); }), pfRegistered: d.pfRegistered, na: d.pack.na || {}, noClientCode: d.clientCodes ? d.people.filter((e) => !d.clientCodes![e.id]).map((e) => e.full_name) : [], people: d.people.length, left: d.leavers.length, fnfNoProof: d.leavers.filter((l) => l.fnf && !l.fnf.proof_path).map((l) => l.employee.full_name) };
}

/** Works out each item, and keeps the pack's complete / missing up to date (the gate on issuing reads them). */
export async function statusOf(sb: SupabaseClient, d: PackData): Promise<ItemState[]> {
  const states = itemStates(factsOf(d)); const missing = missingOf(states); const complete = missing.length === 0;
  if (complete !== d.pack.complete || JSON.stringify(missing) !== JSON.stringify(d.pack.missing || [])) {
    await sb.from("compliance_packs").update({ complete, missing }).eq("id", d.pack.id); d.pack.complete = complete; d.pack.missing = missing;
  }
  return states;
}
