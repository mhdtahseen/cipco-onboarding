"use client";
import { fixIfsc } from "@/lib/idRead";
import { useEffect, useRef, useState } from "react";
import { swrDrop } from "@/lib/swr";
import Link from "next/link";
import { stageLabel } from "@/lib/pipeline";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { ARRIVAL_FIELD, EMPTY, FIELD_GROUPS, PAYROLL_GROUP, PCC_GROUP, REGISTER_FIELDS, REGISTER_OFFICE, REGISTER_SELF, validate, withPoliceStation, type FieldDef } from "@/lib/fields";
import { usePoliceLists } from "@/lib/policeStations";
import ListPick from "@/components/ListPick";
import ProjectLinks from "@/components/employees/ProjectLinks";
import Journeys from "@/components/employees/Journeys";

/** Stationed at: Site (posted to one project, on its attendance) or Head office (no posting, linked to projects). Departments that are head office by default. */
const STATION_FIELD: FieldDef = { key: "stationed_at", label: "Stationed at", hint: "Head office: never on a site's attendance or onsite team; linked to projects for gate passes." };
const isHeadOfficeDept = (d: string) => ["ops", "operations", "csuite"].includes(String(d || "").trim().toLowerCase().replace(/[\s_-]+/g, ""));
import PromptDialog, { type PromptSpec } from "./PromptDialog";
import { Icon } from "./NavIcons";
import { DEFAULT_CFG, calcSalary } from "@/lib/salary";
import type { Department, Employee, Project } from "@/lib/types";

export default function EmployeeForm({ initial, onSaved }: { initial: Record<string, any> | null; onSaved?: (e: any) => void }) {
  const [v, setV] = useState<Record<string, any>>(initial ?? EMPTY); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [dup, setDup] = useState<{ id: string; full_name: string; why: string; where: string } | null>(null); const router = useRouter();
  const [dlg, setDlg] = useState<PromptSpec | null>(null); const [shown, setShown] = useState<string[]>([]); const [copied, setCopied] = useState("");
  const ask = (s: Omit<PromptSpec, "resolve">) => new Promise<string | null>((res) => setDlg({ ...s, resolve: (x) => { setDlg(null); res(x); } }));
  // If the record changes from outside the form (e.g. a candidate's self-fill answers were applied), show the new values
  // without discarding anything else typed in the meantime.
  const prev = useRef(initial);
  useEffect(() => {
    const before = prev.current; prev.current = initial; if (!initial || !before || initial === before) return;
    const diff: Record<string, any> = {}; Object.keys(initial).forEach((k) => { if (k !== "updated_at" && JSON.stringify(initial[k]) !== JSON.stringify(before[k])) diff[k] = initial[k]; });
    if (Object.keys(diff).length) setV((p) => ({ ...p, ...diff }));
  }, [initial]);
  const [projects, setProjects] = useState<Project[]>([]); const [depts, setDepts] = useState<Department[]>([]);
  useEffect(() => { (async () => {
    const sb = supabase(); const [p, d] = await Promise.all([sb.from("projects").select("*").order("name"), sb.from("departments").select("*").eq("active", true).order("name")]);
    setProjects((p.data || []) as Project[]); setDepts((d.data || []) as Department[]);   // empty until the projects migration has been run
  })(); }, []);
  const warn = validate(v); const isNew = !initial;
  // "Unsaved" = any field differs from the saved record (or from the blank form when adding a candidate)
  const ref0 = (initial ?? EMPTY) as Record<string, any>;
  const dirty = [...FIELD_GROUPS, PAYROLL_GROUP, PCC_GROUP, { fields: [STATION_FIELD, ...REGISTER_FIELDS, ARRIVAL_FIELD] }].flatMap((g) => g.fields).some((f) => String(v[f.key] ?? "") !== String(ref0[f.key] ?? "")) || String(v.project_id ?? "") !== String(ref0.project_id ?? "");
  useEffect(() => { if (!dirty) return; const warnLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", warnLeave); return () => window.removeEventListener("beforeunload", warnLeave); }, [dirty]);
  const payGroup = { ...PAYROLL_GROUP, fields: PAYROLL_GROUP.fields.filter((f) => f.key !== "esic_no" || (!!initial && "esic_no" in (initial as object))) };   // the ESIC number appears once 2026-10-esic-number.sql has added the column
  // the police station of the permanent address sits in Address, right after PIN, once 2026-11-pcc-form.sql has added its column
  const hasPs = !!initial && "native_police_station" in (initial as object);
  // Stationed at (2026-11-stationed-at.sql), just before Project: a head-office person has no site posting, only project links (below the form)
  const hasStation = !!initial && "stationed_at" in (initial as object); const headOffice = hasStation && v.stationed_at === "head_office";
  // Employee Register (Form IV) details (2026-12-compliance-pack.sql): nationality, education and identification mark under Personal; category and service book no. under Employment
  const hasReg = !!initial && "nationality" in (initial as object); const hasArr = !!initial && "arrived_on" in (initial as object);
  const fieldGroups = FIELD_GROUPS.map((g) => (g.title === "Address" && hasPs ? { ...g, fields: withPoliceStation(g.fields) }
    : g.title === "Employment" ? { ...g, fields: [...(hasStation ? g.fields.flatMap((f) => (f.key === "project" ? [STATION_FIELD, f] : [f])) : g.fields), ...(hasReg ? REGISTER_OFFICE : [])].flatMap((f) => (f.key === "join_date" && hasArr ? [f, ARRIVAL_FIELD] : [f])) }
    : g.title === "Personal" && hasReg ? { ...g, fields: [...g.fields, ...REGISTER_SELF] } : g));
  const groups = isNew ? [{ title: "Candidate", fields: FIELD_GROUPS.flatMap((g) => g.fields).filter((f) => ["full_name", "phone", "email", "designation", "department"].includes(f.key)) }] : [...fieldGroups, ...(initial && "pay_mode" in (initial as object) ? [payGroup] : [])];   // the payroll group appears once its migration has added the columns
  // State → District → police station come from the police-station lists; changing the State or District clears what depends on it
  const ps = usePoliceLists(v.state, v.district);
  const pick = (k: "state" | "district" | "native_police_station", x: string) => setV((p) => ({ ...p, [k]: x,
    ...(k === "state" && x !== p.state ? { district: "", ...(hasPs ? { native_police_station: "" } : {}) } : {}),
    ...(k === "district" && x !== p.district && hasPs ? { native_police_station: "" } : {}) }));
  const listFor = (k: string) => (k === "state" ? ps.states : k === "district" ? ps.districts : ps.stations);
  const need: Record<string, string> = { Employment: "needed for offer", Personal: "needed for joining forms", Family: "needed for joining forms", Address: "needed for joining forms", "Statutory & bank": "needed for joining forms", "Nominee & emergency contact": "needed for joining forms" };
  const set = (k: string, val: any) => setV((p) => ({ ...p, [k]: val }));
  async function addDept() {
    const name = (await ask({ title: "Add a department", label: "Department name", hint: "It will be available in the dropdown from now on.", confirmLabel: "Add", validate: (x) => (x ? null : "Enter a name") }))?.trim(); if (!name) return;
    const ex = depts.find((d) => d.name.toLowerCase() === name.toLowerCase()); if (ex) { set("department", ex.name); return; }
    const { data, error } = await supabase().from("departments").insert({ name }).select().single();
    if (error) { setMsg(error.message + " — has the projects & departments SQL migration been run?"); return; }
    setDepts((l) => [...l, data as Department].sort((a, b) => a.name.localeCompare(b.name))); set("department", name);
  }
  function pickProject(id: string) {
    if (id === "__legacy") return;
    if (!id) { setV((p) => ({ ...p, project: "", project_id: null })); return; }
    const pr = projects.find((x) => x.id === id); if (!pr) return;
    setV((p) => ({ ...p, project: pr.name, project_id: pr.id, ...(pr.location ? { site_location: pr.location } : {}) }));   // location follows the project
  }
  const refField = (key: string) => {
    if (key === "department") {
      const cur = v.department ?? ""; const hit = depts.find((d) => d.name.toLowerCase() === cur.toLowerCase()); const val = hit?.name ?? cur;
      return <select className="inp" value={val} onChange={(e) => (e.target.value === "__new" ? addDept() : setV((p) => ({ ...p, department: e.target.value, ...(hasStation && isHeadOfficeDept(e.target.value) ? { stationed_at: "head_office" } : {}) })))}><option value=""></option>{cur && !hit && <option value={cur}>{cur}</option>}{depts.map((d) => <option key={d.id}>{d.name}</option>)}<option value="__new">+ Add new department…</option></select>;
    }
    if (headOffice) return <p className="inp !bg-slate-50 text-slate-500 text-sm">No site posting. Head-office people are linked to projects below.</p>;
    const sel = projects.find((x) => x.id === v.project_id); const active = projects.filter((x) => x.status === "active");
    const val = v.project_id && sel ? sel.id : v.project ? "__legacy" : "";
    return <><select className="inp" value={val} onChange={(e) => pickProject(e.target.value)}><option value=""></option>
      {val === "__legacy" && <option value="__legacy">{v.project} (not in project list)</option>}
      {sel && sel.status === "closed" && <option value={sel.id}>{sel.name} (closed)</option>}
      {active.map((x) => <option key={x.id} value={x.id}>{x.name}{x.location ? ` — ${x.location}` : ""}</option>)}</select>
      <Link href="/projects" className="text-xs text-blue-700">Manage projects</Link></>;
  };
  async function save() {
    if (!v.full_name) { setMsg("Full name is required"); return; }
    if (hasReg && !String(v.nationality ?? "").trim()) { setMsg("Enter the nationality (Personal)."); return; }
    if (v.arrived_on && v.join_date && v.arrived_on > v.join_date) { setMsg("Arrived on site should be on or before the date of joining."); return; }
    setBusy(true); setMsg("");
    const clean: Record<string, any> = {};
    [...FIELD_GROUPS, ...(!isNew && "pay_mode" in (initial as object) ? [payGroup] : []), ...(!isNew && "native_police_station" in (initial as object) ? [PCC_GROUP] : []), ...(hasReg ? [{ fields: REGISTER_FIELDS }] : []), ...(hasArr ? [{ fields: [ARRIVAL_FIELD] }] : [])].flatMap((g) => g.fields).forEach((f) => { const x = v[f.key]; clean[f.key] = x === "" || x === undefined ? null : f.type === "number" && x !== null ? Number(x) : x; });
    if ("pay_mode" in clean && !clean.pay_mode) clean.pay_mode = "bank";
    if (clean.aadhaar) clean.aadhaar = String(clean.aadhaar).replace(/\s/g, "");
    if (clean.pan) clean.pan = String(clean.pan).toUpperCase(); if (clean.ifsc) clean.ifsc = fixIfsc(String(clean.ifsc), String(clean.bank_name ?? ""));   // the 5th character is always 0; India Post has two codes (lib/idRead.ts)
    if (v.project_id !== undefined) clean.project_id = v.project_id;   // only once the projects migration exists
    if (!isNew && "stationed_at" in (initial as object)) { clean.stationed_at = v.stationed_at || "site"; if (clean.stationed_at === "head_office") clean.project_id = null; }
    if (isNew) { clean.salary = {}; clean.monthly_ctc = null; }   // the salary is set and revised in the Salary tab (salary_revise), never from this form
    clean.updated_at = new Date().toISOString();
    const sb = supabase();
    // Duplicate guard: same phone / email / Aadhaar / PAN = same person. Same name alone only asks for confirmation.
    if (clean.phone) { const d = String(clean.phone).replace(/\D/g, ""); clean.phone = d.length > 10 && d.startsWith("91") ? d.slice(-10) : d; }
    if (clean.email) clean.email = String(clean.email).trim().toLowerCase();
    const keys: [string, string][] = (["phone", "email", "aadhaar", "pan"] as const).filter((k) => clean[k]).map((k) => [k, k === "phone" ? "phone number" : k === "pan" ? "PAN" : k === "aadhaar" ? "Aadhaar" : "email"]);
    setDup(null);
    if (keys.length) {
      let q = sb.from("employees").select("id,full_name,stage,outcome,phone,email,aadhaar,pan").or(keys.map(([k]) => `${k}.eq."${clean[k]}"`).join(","));
      if (v.id) q = q.neq("id", v.id);
      const { data: hit } = await q;
      if (hit?.length) { const h: any = hit[0]; const why = keys.filter(([k]) => h[k] === clean[k]).map(([, l]) => l).join(" / "); setDup({ id: h.id, full_name: h.full_name, why, where: h.outcome === "rejected" ? "Rejected pile" : stageLabel(h.stage) }); setBusy(false); return; }
    }
    if (!v.id || v.full_name !== initial?.full_name) {
      let q = sb.from("employees").select("id,full_name").ilike("full_name", String(clean.full_name).trim().replace(/[%_]/g, "\\$&")).limit(1); if (v.id) q = q.neq("id", v.id);
      const { data: same } = await q;
      if (same?.length && !confirm(`Someone named “${same[0].full_name}” already exists. Save anyway as a separate person?`)) { setBusy(false); return; }
    }
    const res = v.id ? await sb.from("employees").update(clean).eq("id", v.id).select().single() : await sb.from("employees").insert(clean).select().single();
    setBusy(false);
    if (res.error) { setMsg(/emp_no/i.test(res.error.message) && /duplicate key|unique/i.test(res.error.message) ? "That employee number is already used by someone else." : /duplicate key|unique/i.test(res.error.message) ? "A record with the same phone, email, Aadhaar or PAN already exists." : res.error.message); return; }
    swrDrop("employees"); setMsg("Saved ✓"); onSaved?.(res.data);
    if (!v.id) router.push(`/employees/${res.data.id}`);
  }
  // Sensitive numbers show masked until someone asks to see them (stops shoulder-surfing; they stay fully editable once shown)
  const SENSITIVE = ["aadhaar", "pan", "account_no"];
  const mask = (x: string) => (x.length <= 4 ? "••••" : "•".repeat(Math.min(x.length - 4, 8)).replace(/(.{4})/g, "$1 ").trim() + " " + x.slice(-4));
  const INPUT: Record<string, { type?: string; mode?: "numeric" | "tel" | "email"; max?: number; upper?: boolean; auto?: string }> = {
    phone: { type: "tel", mode: "tel", max: 14, auto: "off" }, alt_phone: { type: "tel", mode: "tel", max: 14, auto: "off" }, nominee_phone: { type: "tel", mode: "tel", max: 14, auto: "off" }, emergency_phone: { type: "tel", mode: "tel", max: 14, auto: "off" },
    email: { type: "email", mode: "email", auto: "off" }, aadhaar: { mode: "numeric", max: 14, auto: "off" }, pin: { mode: "numeric", max: 6 }, uan: { mode: "numeric", max: 14 }, account_no: { mode: "numeric", max: 24, auto: "off" },
    pan: { max: 10, upper: true, auto: "off" }, ifsc: { max: 11, upper: true, auto: "off" },
  };
  const filled = (fields: { key: string }[]) => fields.filter((f) => String(v[f.key] ?? "").trim() !== "").length;
  const copy = async (k: string) => { try { await navigator.clipboard.writeText(String(v[k] ?? "")); setCopied(k); setTimeout(() => setCopied(""), 1500); } catch { /* clipboard blocked */ } };
  const copyBtn = (f: { key: string; label: string }) => <button type="button" className="btn btn-sm shrink-0 !px-2" title={copied === f.key ? "Copied" : `Copy ${f.label}`} aria-label={`Copy ${f.label}`} onClick={() => copy(f.key)}>{copied === f.key ? <span className="text-xs text-emerald-700">Copied</span> : <Icon name="copy" className="h-4 w-4" />}</button>;
  const input = (f: { key: string; label: string; type?: string }) => {
    const sensitive = SENSITIVE.includes(f.key) && !!v[f.key]; const hid = sensitive && !shown.includes(f.key);
    if (hid) return (
      <div className="flex items-center gap-1.5">
        <div className="inp !bg-slate-50 font-mono tracking-wide text-slate-700 select-none flex-1 min-w-0 truncate" aria-label={`${f.label} hidden`}>{mask(String(v[f.key]))}</div>
        <button type="button" className="btn btn-sm shrink-0 !px-2" title={`Show ${f.label}`} aria-label={`Show ${f.label}`} onClick={() => setShown([...shown, f.key])}><Icon name="eye" className="h-4 w-4" /></button>
        {copyBtn(f)}</div>);
    const a = INPUT[f.key] ?? {};
    const field = <input disabled={f.key === "emp_no"} placeholder={f.key === "emp_no" ? "Assigned after onboarding" : undefined} className={`inp ${a.upper ? "uppercase" : ""} ${sensitive ? "flex-1 min-w-0" : ""}`} type={a.type ?? f.type ?? "text"} inputMode={a.mode} maxLength={a.max} autoComplete={a.auto} autoCapitalize={a.upper ? "characters" : undefined} aria-invalid={!!warn[f.key]} value={v[f.key] ?? ""} onChange={(e) => set(f.key, a.upper ? e.target.value.toUpperCase() : e.target.value)} />;
    // once shown, it can be hidden again (what was typed is kept)
    if (sensitive) return (
      <div className="flex items-center gap-1.5">{field}
        <button type="button" className="btn btn-sm shrink-0 !px-2" title={`Hide ${f.label}`} aria-label={`Hide ${f.label}`} onClick={() => setShown(shown.filter((k) => k !== f.key))}><Icon name="eye-off" className="h-4 w-4" /></button>
        {copyBtn(f)}</div>);
    return field;
  };
  return (
    <div className="space-y-5">
      <PromptDialog spec={dlg} />
      {!isNew && <p className="text-sm text-slate-500">Fill in only what you have — only the name is required. Letters and forms print blank for anything missing, so complete each section before the stage that needs it.</p>}
      {groups.map((g) => { const n = filled(g.fields); const bad = g.fields.filter((f) => warn[f.key]).length; return (
        <details key={g.title} open className="card group">
          <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex flex-wrap items-center gap-x-3 gap-y-1">
            <Icon name="chevron-down" className="h-4 w-4 text-slate-500 transition-transform -rotate-90 group-open:rotate-0" />
            <h3 className="font-semibold">{g.title}</h3>
            {need[g.title] && <span className="text-xs font-normal text-slate-500">{need[g.title]}</span>}
            <span className={`ml-auto text-xs ${n === g.fields.length ? "text-emerald-700" : "text-slate-500"}`}>{n === g.fields.length ? "✓ Complete" : `${n} of ${g.fields.length} filled`}{bad > 0 && <span className="text-amber-700"> · {bad} to check</span>}</span>
          </summary>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 mt-3">
            {g.fields.map((f) => (
              <div key={f.key} className={f.wide ? "sm:col-span-2 lg:col-span-3" : ""}>
                <label className="lbl">{f.label}</label>
                {f.key === "stationed_at" ? <select className="inp" value={v.stationed_at || "site"} onChange={(e) => set("stationed_at", e.target.value)}><option value="site">Site</option><option value="head_office">Head office</option></select>
                : f.key === "department" || f.key === "project" ? refField(f.key)
                : (f.key === "state" || f.key === "district" || f.key === "native_police_station") && ps.ready ? <ListPick value={v[f.key]} options={listFor(f.key)} onChange={(x) => pick(f.key as "state" | "district" | "native_police_station", x)} />
                : f.type === "select" ? (
                  <select className="inp" value={v[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)}><option value=""></option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                ) : f.type === "textarea" ? (
                  <textarea className="inp" rows={2} value={v[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} />
                ) : input(f)}
                {(f as any).hint && <p className="text-xs text-slate-500 mt-1">{(f as any).hint}</p>}
                {warn[f.key] && <p className="warn">{warn[f.key]}</p>}
              </div>))}
          </div>
        </details>); })}
      {headOffice && v.id && <ProjectLinks employeeId={v.id} projects={projects} />}
      {!isNew && <SalarySummary emp={initial as Employee} />}
      {!isNew && initial?.id && <Journeys emp={initial as Employee} />}
      <div className="flex flex-wrap items-center gap-3 sticky bottom-[var(--bottom-nav-h,0px)] z-10 border-t border-slate-200 bg-[#f6f7fb] py-3">
        <button className="btn btn-primary" disabled={busy || (!isNew && !dirty)} onClick={save}>{busy ? "Saving…" : v.id ? "Save changes" : "Add candidate"}</button>
        {dirty && !busy && <><span className="text-sm text-amber-700">● Unsaved changes</span>{!isNew && <button type="button" className="btn btn-sm" onClick={() => { setV(initial as Record<string, any>); setShown([]); setMsg(""); }}>Discard</button>}</>}
        {msg && <span role="status" className="text-sm text-slate-600">{msg}</span>}
        {dup && <span className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">Already exists — same {dup.why}: <Link className="underline font-medium" href={`/employees/${dup.id}`}>{dup.full_name}</Link> ({dup.where}). Open that record{dup.where === "Rejected pile" ? " and use Reopen" : ""} instead of adding again.</span>}
      </div>
    </div>
  );
}

/** The salary on the Details tab, read-only: it is set and revised in the Salary tab. */
function SalarySummary({ emp }: { emp: Employee }) {
  const s = emp.salary; const c = s && Number(s.amount) > 0 ? calcSalary({ ...DEFAULT_CFG, ...s }, emp.gender) : null; const daily = s?.basis === "daily";
  const rs = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  return (
    <div className="card flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1"><h3 className="font-semibold">Salary</h3>
        {c ? <p className="text-sm text-slate-600">{daily ? `${rs(Number(s!.amount))} a day` : `${rs(c.monthly.ctc)} CTC · ${rs(c.monthly.gross)} gross · ${rs(c.monthly.net)} in hand a month`}{!daily ? ` · ${s!.pf_applicable === false ? "no PF" : "PF"}` : ""}</p> : <p className="text-sm text-slate-500">Not set yet.</p>}</div>
      <Link className="btn" href={`/employees/${emp.id}?tab=salary`}>{c ? "Revise in the Salary tab" : "Set in the Salary tab"}</Link>
    </div>
  );
}
