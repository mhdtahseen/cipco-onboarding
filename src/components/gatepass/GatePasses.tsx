"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { compressPhoto } from "@/lib/photoCompress";
import { gpDaysLabel, gpDocsFor, gpState, gpWarnings, type GpRow } from "@/lib/gatePass";

// Gate passes (2026-12-gate-pass.sql; docs/GATE_PASS.md). The site's Supervisor runs each person's cycle here, from the phone: the temporary pass,
// the documents for the client's file, the medical, the sheet and the forms for the client, the file submitted, and at the end the photo of the
// gate pass, which completes it. The office sees the same list (Employees → Gate passes) and steps in when asked.
// `canEdit`: may run the cycle. `office`: Admin or Operations (already-has-one, reopen, clearing a request for help, opening the employee page).
const dmy = (iso: string | null) => (iso ? new Date(iso.slice(0, 10) + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const CHIP: Record<string, string> = { issued: "bg-emerald-50 text-emerald-800", submitted: "bg-sky-50 text-sky-800", ready: "bg-violet-50 text-violet-800", waiting: "bg-amber-50 text-amber-800" };

export default function GatePasses({ pid, projectName, canEdit, office, startOpen = false }: { pid: string; projectName: string; canEdit: boolean; office: boolean; startOpen?: boolean }) {
  const [rows, setRows] = useState<GpRow[] | null>(null); const [off, setOff] = useState(false); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const [open, setOpen] = useState<string>(""); const [sel, setSel] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [showDone, setShowDone] = useState(false);
  const today = istToday(); const sb = () => supabase();
  const load = useCallback(async () => {
    const { data, error } = await sb().rpc("gate_pass_list", { p_project: pid });
    if (error) { if (/gate_pass_list|schema cache|PGRST202/i.test(`${error.code} ${error.message}`)) setOff(true); else setErr(error.message); setRows([]); return; }
    setRows((data ?? []) as GpRow[]);
  }, [pid]);
  useEffect(() => { setRows(null); setSel([]); setOpen(""); setErr(""); setMsg(""); load(); }, [load]);
  useEffect(() => { if (startOpen) document.getElementById("gate-passes")?.scrollIntoView({ behavior: "smooth" }); }, [startOpen, rows === null]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function call(fn: string, args: Record<string, unknown>, done = "") { setErr(""); setMsg(""); const { error } = await sb().rpc(fn, args); if (error) { setErr(error.message); return false; } if (done) setMsg(done); await load(); return true; }
  const set = (r: GpRow, patch: Record<string, string>, done = "") => call("gate_pass_set", { p_employee: r.employee_id, p_project: pid, p_patch: patch }, done);
  async function upload(r: GpRow, kind: string, picked: File) {
    setErr(""); setMsg(""); setBusy(`${r.employee_id}:${kind}`);
    try {
      const file = /^image\//.test(picked.type) ? (await compressPhoto(picked)).file : picked;
      const fd = new FormData(); fd.append("file", file); fd.append("employeeId", r.employee_id); fd.append("projectId", pid); fd.append("kind", kind);
      const res = await fetch("/api/gate-pass/upload", { method: "POST", body: fd });
      if (!res.ok) { setErr(await res.text()); return; }
      const j = (await res.json()) as { esic?: { status: string; number?: string; reason: string } | null };
      setMsg(j.esic?.status === "saved" ? `${r.name}: ESIC number ${j.esic.number} read from the card and saved ✓` : j.esic && j.esic.status !== "skipped" ? `${r.name}: card uploaded, but the ESIC number was not saved (${j.esic.reason}). The office has been asked to check.` : `${r.name}: uploaded ✓`);
      await load();
    } finally { setBusy(""); }
  }
  // the sheet for the client: new client employee codes are shown and confirmed first (they are permanent), then one sheet for everyone chosen
  async function sheet(ids: string[]) {
    setErr(""); setMsg(""); const chosen = (rows ?? []).filter((r) => ids.includes(r.employee_id));
    const gaps = chosen.map((r) => ({ r, m: [...gpState(r, today).missing, ...gpWarnings(r)] })).filter((x) => x.m.length);
    const posted = chosen.filter((r) => !r.head_office).map((r) => r.employee_id); let fresh: { full_name: string; code: string }[] = [];
    if (posted.length) {
      const dry = await sb().rpc("client_codes_assign", { p_employees: posted, p_dry: true }); if (dry.error) return setErr(dry.error.message);
      fresh = ((dry.data ?? []) as { full_name: string; code: string; is_new: boolean }[]).filter((x) => x.is_new);
    }
    const text = [`ImportEmployee sheet for ${chosen.length} ${chosen.length === 1 ? "person" : "people"}.`,
      gaps.length ? `\nNot complete yet (their columns will be blank):\n${gaps.map((x) => `${x.r.name}: ${x.m.join(", ")}`).join("\n")}` : "",
      fresh.length ? `\nNew client employee codes (permanent once given):\n${fresh.map((x) => `${x.full_name} → ${x.code}`).join("\n")}` : "",
      "\nThe sheet has Aadhaar, PAN and bank details: send it only to the client's HR. This download is recorded."].join("\n");
    if (!confirm(text + "\n\nDownload it?")) return;
    window.location.href = `/api/gate-pass/sheet?project=${pid}&ids=${ids.join(",")}`; setTimeout(load, 4000);
  }
  async function submitted(ids: string[]) {
    const chosen = (rows ?? []).filter((r) => ids.includes(r.employee_id) && !r.submitted_on && !r.issued_on); if (!chosen.length) return;
    const gaps = chosen.map((r) => ({ r, m: gpState(r, today).missing })).filter((x) => x.m.length);
    if (!confirm(`Mark the file as submitted to the client today for ${chosen.map((r) => r.name).join(", ")}?${gaps.length ? `\n\nStill missing:\n${gaps.map((x) => `${x.r.name}: ${x.m.join(", ")}`).join("\n")}` : ""}`)) return;
    for (const r of chosen) if (!(await set(r, { submitted_on: today }))) return;
    setMsg(`File submitted for ${chosen.length} ${chosen.length === 1 ? "person" : "people"} ✓`); setSel([]);
  }

  if (off || rows === null || !rows.length) return rows === null ? <div className="skeleton h-16 w-full" /> : null;   // no gate passes at this project's client, or not set up yet
  const pending = rows.filter((r) => !r.issued_on), done = rows.filter((r) => r.issued_on); const picked = sel.filter((id) => pending.some((r) => r.employee_id === id));
  const row = (r: GpRow) => {
    const st = gpState(r, today), isOpen = open === r.employee_id, edit = canEdit && (!r.issued_on || office), warn = gpWarnings(r); const up = (k: string) => busy === `${r.employee_id}:${k}`;
    const pick = (kind: string, label: string, cls = "btn btn-sm") => edit && <label className={`${cls} cursor-pointer`}>{up(kind) ? "Uploading…" : label}
      <input type="file" className="hidden" accept="image/*,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(r, kind, f); }} /></label>;
    const view = (what: "temp" | "pass") => <a className="text-xs text-blue-700 underline" href={`/api/gate-pass/file?employee=${r.employee_id}&project=${pid}&what=${what}`} target="_blank" rel="noreferrer">View</a>;
    const tick = (on: boolean) => <span className={on ? "text-emerald-600" : "text-slate-300"} aria-hidden>{on ? "✓" : "○"}</span>;
    const date = (key: string, label: string, value: string | null, max?: string) => <label className="block"><span className="lbl">{label}</span>
      <input className="inp" type="date" disabled={!edit} max={max} defaultValue={value ?? ""} key={`${key}:${value ?? ""}`} onBlur={(e) => { if (e.target.value !== (value ?? "")) set(r, { [key]: e.target.value }); }} /></label>;
    return (
      <li key={r.employee_id} className="py-2.5" data-gp-row>
        <div className="flex items-start gap-2">
          {canEdit && !r.issued_on && <input type="checkbox" className="mt-1.5 h-4 w-4 shrink-0" aria-label={`Choose ${r.name}`} checked={sel.includes(r.employee_id)} onChange={(e) => setSel(e.target.checked ? [...sel, r.employee_id] : sel.filter((x) => x !== r.employee_id))} />}
          <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? "" : r.employee_id)}>
            <div className="font-medium break-words">{r.name}{r.client_code ? <span className="ml-1.5 text-xs font-normal text-slate-500">{r.client_code}</span> : null}</div>
            <div className="text-xs text-slate-500">{[r.designation, r.head_office ? "head office" : "", r.join_date ? `joined ${dmy(r.join_date)}` : ""].filter(Boolean).join(" · ")}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${CHIP[st.key]}`}>{st.label}{st.key === "issued" && r.issued_on && !r.had_before ? ` · ${dmy(r.issued_on)}` : ""}{st.key === "submitted" ? ` ${dmy(r.submitted_on)}` : ""}</span>
              {st.daysLeft !== null && <span className={`rounded-full px-2 py-0.5 text-[11px] ${st.expired ? "bg-rose-100 text-rose-900" : st.daysLeft <= 2 ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>{gpDaysLabel(st.daysLeft)}</span>}
              {r.help_note && <span className="rounded-full px-2 py-0.5 text-[11px] bg-rose-50 text-rose-800">Office asked to help</span>}
            </div>
            {!isOpen && st.key === "waiting" && <div className="mt-1 text-xs text-slate-500">Missing: {st.missing.join(", ")}</div>}
          </button>
          <span className="mt-1 text-slate-400 text-xs" aria-hidden>{isOpen ? "▲" : "▼"}</span>
        </div>
        {isOpen && <div className="mt-3 space-y-4 rounded-xl border border-slate-200 p-3 text-sm" data-gp-detail>
          {r.help_note && <div className="rounded-lg bg-rose-50 px-3 py-2 text-rose-900"><b>Asked the office:</b> {r.help_note}
            {(office || canEdit) && <button className="ml-2 underline" onClick={() => call("gate_pass_help", { p_employee: r.employee_id, p_project: pid, p_note: "" }, `${r.name}: marked as sorted ✓`)}>{office ? "Sorted" : "Withdraw"}</button>}</div>}

          <section className="space-y-2"><h3 className="font-medium">1 · Temporary entry pass</h3>
            <div className="flex flex-wrap items-center gap-2">{tick(r.has_temp_form)}<span>Photo of the application form</span>{r.has_temp_form && view("temp")}{pick("temp", r.has_temp_form ? "Replace photo" : "Take photo", r.has_temp_form ? "btn btn-sm" : "btn btn-sm btn-primary")}</div>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" disabled={!edit} checked={r.hod_ok} onChange={(e) => set(r, { hod_ok: String(e.target.checked) })} />HOD approval signed</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" disabled={!edit} checked={r.ehs_ok} onChange={(e) => set(r, { ehs_ok: String(e.target.checked) })} />EHS (safety) signed</label></div>
            <div className="grid gap-3 sm:grid-cols-2">{date("safety_date", "Safety induction completed on", r.safety_date, today)}{date("temp_valid_to", "Temporary pass valid till", r.temp_valid_to)}</div>
          </section>

          <section className="space-y-2"><h3 className="font-medium">2 · Documents for the client&apos;s file</h3>
            <ul className="space-y-1.5">{gpDocsFor(r).map((d) => { const has = r.docs.includes(d.key); return (
              <li key={d.key} className="flex flex-wrap items-center gap-2">{tick(has)}<span className={has ? "" : "text-slate-600"}>{d.label}{!d.needed ? <span className="text-xs text-slate-400"> (for the ESIC number)</span> : null}</span>{pick(d.key, has ? "Replace" : "Upload")}</li>); })}</ul>
            {!r.head_office && <div className="flex items-center gap-2">{tick(r.has_esic)}<span>ESIC number on record{r.has_esic ? "" : ": read from the e-Pehchan card when you upload it"}</span></div>}
            <p className="text-xs text-slate-500">Uploaded documents go to the office; they cannot be opened from here.</p>
          </section>

          {!r.head_office && <section className="space-y-2"><h3 className="font-medium">3 · Medical</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className="lbl">Result on Form 32</span><select className="inp" disabled={!edit} value={r.medical_result ?? ""} onChange={(e) => (e.target.value !== "unfit" || confirm(`Record ${r.name} as UNFIT? The office is told at once and their gate pass cannot go ahead.`)) && set(r, { medical_result: e.target.value })}>
                <option value="">Not entered</option><option value="fit">FIT</option><option value="unfit">UNFIT</option></select></label>
              {date("medical_date", "Date of the medical examination", r.medical_date, today)}</div>
          </section>}

          <section className="space-y-2"><h3 className="font-medium">{r.head_office ? "3" : "4"} · Print and submit</h3>
            {canEdit && <div className="flex flex-wrap gap-2">
              <a className="btn btn-sm" href={`/api/gate-pass/forms/kit?employee=${r.employee_id}&gp=${pid}`} target="_blank" rel="noreferrer">Print the joining kit</a>
              <a className="btn btn-sm" href={`/api/gate-pass/forms/pcc?employee=${r.employee_id}&gp=${pid}&project=${pid}`} target="_blank" rel="noreferrer">Police verification form</a>
              <button className="btn btn-sm" onClick={() => sheet([r.employee_id])}>ImportEmployee sheet</button></div>}
            <div className="text-xs text-slate-500">{r.sheet_on ? `Sheet last downloaded ${dmy(r.sheet_on)}. ` : ""}The kit has the joining form, PF Form 11, Gratuity Form F, Aadhaar and bank passbook. Each download is recorded.</div>
            {st.missing.length > 0 && !r.submitted_on && <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Still missing: {st.missing.join(", ")}</div>}
            {warn.length > 0 && !r.issued_on && <div className="text-xs text-amber-800">Note: {warn.join("; ")}.</div>}
            <div className="flex flex-wrap items-center gap-2">{tick(!!r.submitted_on)}<span>{r.submitted_on ? `File submitted to the client on ${dmy(r.submitted_on)}` : "File not submitted yet"}</span>
              {edit && !r.issued_on && (r.submitted_on ? <button className="text-xs underline text-slate-500" onClick={() => confirm("Undo: the file was not submitted?") && set(r, { submitted_on: "" })}>Undo</button>
                : <button className="btn btn-sm btn-primary" onClick={() => submitted([r.employee_id])}>Mark submitted today</button>)}</div>
          </section>

          <section className="space-y-2"><h3 className="font-medium">{r.head_office ? "4" : "5"} · Gate pass</h3>
            {r.had_before ? <p className="text-slate-600">Already had a gate pass before this was tracked.</p> : <>
              <div className="flex flex-wrap items-center gap-2">{tick(r.has_pass)}<span>Photo of the gate pass</span>{r.has_pass && view("pass")}{!r.issued_on && pick("pass", r.has_pass ? "Replace photo" : "Take photo", "btn btn-sm")}</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block"><span className="lbl">Gate pass number</span><input className="inp" disabled={!edit} defaultValue={r.pass_no} key={`no:${r.pass_no}`} maxLength={40} onBlur={(e) => { if (e.target.value.trim() !== r.pass_no) set(r, { pass_no: e.target.value }); }} /></label>
                {date("pass_valid_to", "Valid till (if printed on it)", r.pass_valid_to)}</div></>}
            {r.issued_on ? <div className="flex flex-wrap items-center gap-2 text-emerald-800"><span>✓ Complete{r.had_before ? "" : ` · issued ${dmy(r.issued_on)}`}</span>
                {office && <button className="text-xs underline text-slate-500" onClick={() => confirm(`Reopen ${r.name}'s gate pass?`) && call("gate_pass_reopen", { p_employee: r.employee_id, p_project: pid }, `${r.name}: reopened`)}>Reopen</button>}</div>
              : canEdit && <div className="flex flex-wrap items-center gap-2">
                <button className="btn btn-primary" disabled={!r.has_pass} onClick={() => call("gate_pass_issue", { p_employee: r.employee_id, p_project: pid }, `${r.name}: gate pass complete ✓`)}>Gate pass received: complete</button>
                {!r.has_pass && <span className="text-xs text-slate-500">Take the photo of the gate pass first.</span>}
                {office && <button className="btn btn-sm" onClick={() => confirm(`${r.name} already has a gate pass (from before this was tracked)?`) && call("gate_pass_issue", { p_employee: r.employee_id, p_project: pid, p_had_before: true }, `${r.name}: marked as already having a gate pass ✓`)}>Already has one</button>}</div>}
          </section>

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
            {canEdit && !r.issued_on && !r.help_note && <button className="btn btn-sm" onClick={() => { const n = prompt(`What should the office help with for ${r.name}? (for example: the name on the PCC does not match the Aadhaar)`); if (n?.trim()) call("gate_pass_help", { p_employee: r.employee_id, p_project: pid, p_note: n }, "The office has been asked ✓"); }}>Ask the office for help</button>}
            {office && <Link className="text-sm text-blue-700 underline" href={`/employees/${r.employee_id}`}>Open employee page</Link>}
          </div>
        </div>}
      </li>);
  };
  return (
    <section className="card space-y-2" id="gate-passes" data-gate-passes>
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-medium">Gate passes{projectName ? ` · ${projectName}` : ""}</h2>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${pending.length ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{pending.length ? `${pending.length} pending` : "all done"}</span></div>
      <p className="text-xs text-slate-500">Tap a person to run their gate pass: temporary pass, documents, medical, file submitted, then the photo of the gate pass. It is complete only when that photo is in.</p>
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700" role="status">{msg}</p>}
      {canEdit && picked.length > 0 && <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm pop">
        <span className="text-sm font-medium">{picked.length} chosen</span>
        <button className="btn btn-sm" onClick={() => sheet(picked)}>ImportEmployee sheet</button>
        <button className="btn btn-sm btn-primary" onClick={() => submitted(picked)}>Mark file submitted</button>
        {office && <button className="btn btn-sm" onClick={async () => { if (!confirm(`Mark ${picked.length} ${picked.length === 1 ? "person" : "people"} as already having a gate pass?`)) return; for (const id of picked) if (!(await call("gate_pass_issue", { p_employee: id, p_project: pid, p_had_before: true }))) return; setSel([]); setMsg("Marked ✓"); }}>Already have a gate pass</button>}
        <button className="ml-auto text-xs underline text-slate-500" onClick={() => setSel([])}>Clear</button></div>}
      {pending.length > 0 ? <>
        {canEdit && pending.length > 1 && <button className="text-xs text-blue-700 underline" onClick={() => setSel(picked.length === pending.length ? [] : pending.map((r) => r.employee_id))}>{picked.length === pending.length ? "Choose none" : "Choose all pending"}</button>}
        <ul className="divide-y divide-slate-100">{pending.map(row)}</ul></> : <p className="text-sm text-slate-500">Everyone at this site has their gate pass.</p>}
      {done.length > 0 && <div><button className="text-xs text-blue-700 underline" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} the {done.length} with a gate pass</button>
        {showDone && <ul className="divide-y divide-slate-100">{done.map(row)}</ul>}</div>}
    </section>
  );
}
