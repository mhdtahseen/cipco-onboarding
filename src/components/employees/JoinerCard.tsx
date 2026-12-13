"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { istToday } from "@/lib/attendance";
import { FIELD_GROUPS, PCC_GROUP, missingRequired } from "@/lib/fields";
import { openViewer } from "@/lib/viewer";
import type { Employee } from "@/lib/types";
import PromptDialog, { type PromptSpec } from "@/components/PromptDialog";

// A new joiner added from a site (by a Supervisor / Site Engineer, or through the site's QR link: 2026-12-new-joiners.sql), on their employee page.
// The Admin reviews what they filled in and approves, sends it back, or does not approve it here (this used to be the "To approve" list on New
// joiners). Approving goes through joiner_approve, which also opens the attendance catch-up: so for these people the ordinary self-fill card's
// "Apply to candidate" is not shown (see the employee page).
export type JoinerInvite = { id: string; status: string; source: "supervisor" | "site_link"; submission: Record<string, string>; files: Record<string, string>;
  submitted_at: string | null; confirmed_at: string | null; decided_at: string | null; expires_at: string; return_note: string | null; created_at: string };
const LABEL: Record<string, string> = Object.fromEntries([...FIELD_GROUPS.flatMap((g) => g.fields), ...PCC_GROUP.fields].map((f) => [f.key, f.label]));
const DOC: Record<string, string> = { aadhaar: "Aadhaar", pan: "PAN", bank: "Bank passbook / cheque", uan: "UAN / PF", photo: "Photo", resume: "Resume" };
const dmy = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/** The person's site invite (the latest one not withdrawn), or null when they were added by the office. */
export async function loadJoinerInvite(employeeId: string): Promise<JoinerInvite | null> {
  const { data, error } = await supabase().from("form_invites").select("id, status, source, submission, files, submitted_at, confirmed_at, decided_at, expires_at, return_note, created_at")
    .eq("employee_id", employeeId).in("source", ["supervisor", "site_link"]).neq("status", "revoked").order("created_at", { ascending: false }).limit(1);
  if (error) return null;   // before the new-joiners migration: nobody is a joiner
  return ((data ?? [])[0] as JoinerInvite) ?? null;
}

export default function JoinerCard({ emp, invite, onChanged }: { emp: Employee; invite: JoinerInvite; onChanged: () => void }) {
  const { role } = useRole(); const admin = role === "admin";
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [dlg, setDlg] = useState<PromptSpec | null>(null);
  const ask = (s: Omit<PromptSpec, "resolve">) => new Promise<string | null>((res) => setDlg({ ...s, resolve: (x) => { setDlg(null); res(x); } }));
  const act = useCallback(async (fn: string, args: Record<string, unknown>) => { setErr(""); setBusy(true); const { error } = await supabase().rpc(fn, args); setBusy(false); if (error) { setErr(error.message); return; } onChanged(); }, [onChanged]);
  useEffect(() => setErr(""), [invite.id]);

  const i = invite; const from = i.source === "site_link" ? "came through the site's joining link (QR)" : "added by the site";
  const waiting = (i.status === "submitted" || i.status === "applied") && !i.decided_at;
  const unconfirmed = i.source === "site_link" && !i.confirmed_at;
  if (i.decided_at) return null;   // approved or not approved: the record says the rest

  if (!waiting) return (
    <div className="card !py-3 border-sky-200 bg-sky-50/50 text-sm flex flex-wrap items-center gap-2">
      <span className="rounded-full px-2 py-0.5 text-[11px] bg-sky-100 text-sky-900">New joiner from site</span>
      <span className="text-slate-700">{emp.full_name} was {from} on {dmy(i.created_at)}.</span>
      <span className="text-slate-500">{i.status === "returned" ? `Sent back for corrections${i.return_note ? `: “${i.return_note}”` : ""}. Waiting for them to fill it again.` : new Date(i.expires_at) < new Date() ? `Their link expired on ${dmy(i.expires_at)}; the site can send a new one.` : "Waiting for them to fill in the form."}</span>
    </div>);

  const files = Object.entries(i.files ?? {}); const fields = Object.entries(i.submission ?? {}).filter(([, v]) => String(v ?? "").trim());
  const view = (p: string) => `/api/docs/view?path=${encodeURIComponent(p)}`;
  const late = emp.join_date && emp.join_date < istToday();
  // details payroll and the registers need, neither filled in nor on the record (the form now insists on them; older forms may not have them)
  const miss = missingRequired((k) => !!String(i.submission?.[k] ?? "").trim() || !!String((emp as any)[k] ?? "").trim()).map((r) => r.label);
  const docsMissing = ["aadhaar", "bank", "photo"].filter((d) => !(i.files ?? {})[d]).map((d) => DOC[d] ?? d);
  return (
    <section className="card space-y-3 border-sky-300 bg-sky-50/40" data-joiner-review>
      <PromptDialog spec={dlg} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full px-2 py-0.5 text-[11px] bg-sky-100 text-sky-900">New joiner from site</span>
        <h2 className="font-semibold">Waiting for your approval</h2>
        <span className="text-sm text-slate-500">{from} · filled in {dmy(i.submitted_at)} · joins {dmy(emp.join_date)}</span>
      </div>
      {unconfirmed && <p className="text-sm text-amber-800">The site has not confirmed this person joined yet.</p>}
      {(miss.length > 0 || docsMissing.length > 0) && <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-joiner-missing>
        <b>Not filled in:</b> {[...miss, ...docsMissing.map((d) => `${d} (document)`)].join(", ")}. <span className="text-amber-800">Payroll and the compliance registers need these. Send it back so they fill them in, or approve now and send a link to complete them from their page.</span></div>}
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 text-sm">{fields.map(([k, v]) => <div key={k} className="flex gap-2"><span className="w-44 shrink-0 text-slate-500">{LABEL[k] ?? k}</span><span className="break-words min-w-0">{v}</span></div>)}</div>
      <div className="flex flex-wrap gap-2">{files.length ? files.map(([d, p], n) => <button key={d} type="button" className="btn btn-sm" onClick={() => openViewer(files.map(([dd, pp]) => ({ src: view(pp), name: DOC[dd] ?? dd })), n)}>📄 {DOC[d] ?? d}</button>) : <span className="text-xs text-amber-800">No documents uploaded.</span>}</div>
      {err && <p className="warn" role="alert">{err}</p>}
      {admin ? <div className="flex flex-wrap gap-2">
        {unconfirmed && <button className="btn" disabled={busy} onClick={() => act("joiner_confirm", { p_invite: i.id })}>Confirm joined</button>}
        <button className="btn btn-primary" disabled={busy || unconfirmed} title={unconfirmed ? "Confirm they joined first" : ""}
          onClick={() => (!miss.length || confirm(`${emp.full_name}'s form is missing: ${miss.join(", ")}.\n\nApprove anyway? You can send a link to complete them from their page afterwards.`)) && confirm(`Approve ${emp.full_name}? Their details and documents go on their record and they appear on ${emp.project || "the project"}'s attendance from ${dmy(emp.join_date)}.${late ? `\n\n${dmy(emp.join_date)} to yesterday are probably locked already: the site can fill their attendance and meals for those days for 3 days (catch-up).` : ""}`) && act("joiner_approve", { p_invite: i.id })}>{busy ? "Working…" : "Approve"}</button>
        <button className="btn" disabled={busy} onClick={async () => { const n = await ask({ title: "Send back", label: "What should they correct?", hint: "They see this on their link; the site can share it again.", confirmLabel: "Send back", validate: (v) => (v.trim().length < 3 ? "Say what to correct" : null) }); if (n) act("joiner_send_back", { p_invite: i.id, p_note: n.trim() }); }}>Send back</button>
        <button className="btn btn-danger" disabled={busy} onClick={async () => { const n = await ask({ title: "Not approved", label: "Why not?", hint: "Kept on their record. They move to Rejected.", confirmLabel: "Not approved", validate: () => null }); if (n !== null) act("joiner_reject", { p_invite: i.id, p_reason: n }); }}>Not approved</button>
      </div> : <p className="text-xs text-slate-500">Only the Admin approves joiners.</p>}
    </section>);
}
