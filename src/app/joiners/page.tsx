"use client";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { usePerms } from "@/lib/perms";
import { istToday } from "@/lib/attendance";
import { FIELD_GROUPS, PCC_GROUP } from "@/lib/fields";
import { PageLoader } from "@/components/Loader";

// New joiners (2026-12-new-joiners.sql). Supervisors and Site Engineers add the people joining their site and share the self-fill link
// from their phone; or switch on the site's joining link and show its QR. They only ever see names and where each joiner is: what the joiner
// fills in goes to the office. The Admin reviews and approves; an approved joiner goes on the site's attendance from their joining date.
// Approved and not-approved joiners drop off the site's list 2 days after the decision. Operations see the lists (view only).
type Proj = { id: string; name: string; location: string | null };
type Row = { id: string; name: string; state: "link_sent" | "expired" | "filled" | "sent_back" | "approved" | "not_approved"; source: string; needs_confirm: boolean; created_at: string;
  submitted_at: string | null; decided_at: string | null; expires_at: string; token: string | null; phone: string | null; note: string;
  catchup_until?: string | null; catchup_first?: string | null; catchup_blank?: number | null };   // catch-up: their past days open to the site (approved after joining)
type Pending = { id: string; status: string; source: string; project_id: string; submission: Record<string, string>; files: Record<string, string>; submitted_at: string | null; confirmed_at: string | null;
  employees: { full_name: string; phone: string | null; designation: string | null; join_date: string | null } | null };
const STATE: Record<Row["state"], { text: string; cls: string }> = {
  link_sent: { text: "Link sent", cls: "bg-slate-100 text-slate-700" }, expired: { text: "Link expired", cls: "bg-amber-50 text-amber-800" },
  filled: { text: "Filled · waiting for the office", cls: "bg-sky-50 text-sky-800" }, sent_back: { text: "Office asked for corrections", cls: "bg-rose-50 text-rose-800" },
  approved: { text: "Approved ✓", cls: "bg-emerald-50 text-emerald-800" }, not_approved: { text: "Not approved", cls: "bg-slate-100 text-slate-500" },
};
const TRADES = ["Rigger", "Fitter", "Welder", "Helper", "Gas cutter", "Grinder", "Electrician", "Crane operator", "Driver", "Supervisor", "Site engineer", "Safety officer", "Storekeeper"];
const LABEL: Record<string, string> = Object.fromEntries([...FIELD_GROUPS.flatMap((g) => g.fields), ...PCC_GROUP.fields].map((f) => [f.key, f.label]));
const DOC: Record<string, string> = { aadhaar: "Aadhaar", pan: "PAN", bank: "Bank passbook / cheque", uan: "UAN / PF", photo: "Photo", resume: "Resume" };
const dmy = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
const linkOf = (token: string) => `${location.origin}/apply/${token}`;
const message = (name: string, url: string) => `Hello ${name.split(" ")[0]}, welcome to CIPCO. Please fill in your joining details and upload your Aadhaar, PAN and bank passbook here: ${url}`;
const wa = (phone: string | null, text: string) => `https://wa.me/${phone && /^\d{10}$/.test(phone) ? "91" + phone : ""}?text=${encodeURIComponent(text)}`;

export default function Joiners() {
  const { role } = useRole(); const perms = usePerms(); const admin = role === "admin";
  const canAdd = admin || perms.can("joiners", "create");
  const [projects, setProjects] = useState<Proj[] | null>(null); const [pid, setPid] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const blank = { name: "", phone: "", email: "", trade: "", join: istToday(), arrived: "" };
  const [f, setF] = useState(blank); const [share, setShare] = useState<{ name: string; phone: string | null; url: string } | null>(null);
  const sb = () => supabase();
  useEffect(() => { (async () => {   // a supervisor reads only their own projects, so their project is picked for them
    const { data, error } = await sb().from("projects").select("id, name, location").eq("status", "active").order("name");
    if (error) { setErr(error.message); setProjects([]); return; }
    const ps = (data ?? []) as Proj[]; setProjects(ps); setPid((c) => c || ps[0]?.id || "");
  })(); }, []);
  const load = useCallback(async () => {
    if (!pid) return; const { data, error } = await sb().rpc("joiner_list", { p_project: pid });
    if (error) { setErr(/joiner_list|schema cache/i.test(error.message) ? "New joiners needs the 2026-12-new-joiners.sql migration." : error.message); setRows([]); return; } setErr(""); setRows((data ?? []) as Row[]);
  }, [pid]);
  useEffect(() => { setRows(null); setShare(null); load(); }, [load]);
  const proj = projects?.find((p) => p.id === pid);

  async function add() {
    setErr(""); setMsg(""); if (!f.name.trim()) return setErr("Enter the joiner's full name."); if (!f.phone.trim()) return setErr("Enter their mobile number."); if (!f.join) return setErr("Enter the joining date."); if (f.arrived && f.arrived > f.join) return setErr("The arrival on site should be on or before the joining date.");
    setBusy(true); const { data, error } = await sb().rpc("joiner_add", { p_project: pid, p_name: f.name, p_phone: f.phone, p_email: f.email, p_designation: f.trade, p_join_date: f.join, ...(f.arrived ? { p_arrived: f.arrived } : {}) }); setBusy(false);
    if (error) return setErr(error.message);
    const phone = f.phone.replace(/\D/g, "").slice(-10); setShare({ name: f.name.trim(), phone, url: linkOf(data as string) }); setF(blank); await load();
  }
  async function reshare(r: Row) {
    setErr(""); const { data, error } = await sb().rpc("joiner_relink", { p_invite: r.id }); if (error) return setErr(error.message);
    setShare({ name: r.name, phone: r.phone, url: linkOf(data as string) }); await load(); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function act(fn: string, args: Record<string, unknown>, done: string) { setErr(""); setMsg(""); setBusy(true); const { error } = await sb().rpc(fn, args); setBusy(false); if (error) { setErr(error.message); return false; } setMsg(done); await load(); return true; }

  if (projects === null || !role) return <PageLoader />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold sm:mr-auto">New joiners</h1>
        {projects.length > 1 ? <select className="inp w-full sm:!w-auto" aria-label="Project" value={pid} onChange={(e) => setPid(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.location ? ` — ${p.location}` : ""}</option>)}</select>
          : proj ? <span className="text-sm text-slate-600">{proj.name}{proj.location ? ` — ${proj.location}` : ""}</span> : null}</div>
      {!projects.length && <p className="card text-center text-sm text-slate-500">No project has been assigned to you yet. Please ask an admin.</p>}
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700" role="status">{msg}</p>}

      {share && <section className="card space-y-2 border-emerald-200 bg-emerald-50/50" data-share>
        <div className="font-medium">Send {share.name} their link</div>
        <p className="text-sm text-slate-600">They fill in their details and upload Aadhaar, PAN and bank passbook on their phone. The link works for 7 days. No smartphone? <b>Fill it in now</b> opens the form here, to fill in with them and photograph their documents with this phone.</p>
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-primary" href={wa(share.phone, message(share.name, share.url))} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          <a className="btn" href={share.url} target="_blank" rel="noreferrer" data-fill-now>Fill it in now</a>
          <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(message(share.name, share.url)); setMsg("Copied ✓ Paste it in any chat."); } catch { /* blocked */ } }}>Copy message</button>
          {typeof navigator !== "undefined" && "share" in navigator && <button className="btn" onClick={() => navigator.share({ text: message(share.name, share.url) }).catch(() => {})}>Share…</button>}
          <button className="btn" onClick={() => setShare(null)}>Done</button></div>
        <input readOnly className="inp !text-xs" value={share.url} onFocus={(e) => e.target.select()} aria-label="Link" />
      </section>}

      {pid && canAdd && <section className="card space-y-3" data-add-joiner>
        <h2 className="font-medium">Add a joiner</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2 lg:col-span-1"><label className="lbl">Full name</label><input className="inp" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="as on their Aadhaar" /></div>
          <div><label className="lbl">Mobile number</label><input className="inp" type="tel" inputMode="tel" maxLength={14} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="10 digits" /></div>
          <div><label className="lbl">Email <span className="font-normal text-slate-400">(if any)</span></label><input className="inp" type="email" inputMode="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div><label className="lbl">Trade</label><input className="inp" list="trades" value={f.trade} onChange={(e) => setF({ ...f, trade: e.target.value })} placeholder="e.g. Rigger" /><datalist id="trades">{TRADES.map((t) => <option key={t} value={t} />)}</datalist></div>
          <div><label className="lbl">Joining date</label><input className="inp" type="date" value={f.join} onChange={(e) => setF({ ...f, join: e.target.value })} /></div>
          <div><label className="lbl">Arrived on site <span className="font-normal text-slate-400">(if before joining)</span></label><input className="inp" type="date" max={f.join || undefined} value={f.arrived} onChange={(e) => setF({ ...f, arrived: e.target.value })} /><p className="text-xs text-slate-500 mt-1">Meals from this day; attendance from the joining date.</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-2"><button className="btn btn-primary" disabled={busy} onClick={add}>{busy ? "Adding…" : "Add & get the link"}</button>
          <span className="text-xs text-slate-500">Project: {proj?.name}. You will only see their name and where they are; their details go to the office.</span></div>
      </section>}

      {pid && <SiteLink pid={pid} project={proj?.name ?? ""} canEdit={canAdd} onError={setErr} />}

      {pid && <section className="card space-y-2" data-joiners>
        <h2 className="font-medium">Joiners{proj ? ` · ${proj.name}` : ""}</h2>
        {rows === null ? <div className="skeleton h-16 w-full" /> : !rows.length ? <p className="text-sm text-slate-400">Nobody yet.</p> :
          <ul className="divide-y divide-slate-100">{rows.map((r) => (
            <li key={r.id} className="py-2.5 space-y-1.5 sm:space-y-0 sm:flex sm:items-center sm:gap-3">
              <div className="min-w-0 sm:flex-1"><div className="font-medium break-words">{r.name}</div>
                <div className="text-xs text-slate-500">{r.source === "site_link" ? "came through the site link · " : ""}added {dmy(r.created_at)}{r.submitted_at && r.state === "filled" ? ` · filled ${dmy(r.submitted_at)}` : ""}{r.decided_at ? ` · ${dmy(r.decided_at)}` : ""}{r.state === "link_sent" ? ` · link works until ${dmy(r.expires_at)}` : ""}</div>
                {r.state === "sent_back" && r.note && <div className="text-xs text-rose-800">“{r.note}”</div>}</div>
              <div className="flex flex-wrap items-center gap-1.5"><span className={`rounded-full px-2 py-0.5 text-[11px] ${STATE[r.state].cls}`}>{STATE[r.state].text}</span>
              {!!r.catchup_blank && r.catchup_until && <><span className="rounded-full px-2 py-0.5 text-[11px] bg-amber-100 text-amber-900" data-catchup-chip>Catch-up: {r.catchup_blank} day{r.catchup_blank === 1 ? "" : "s"} to fill · open until {dmy(r.catchup_until)}</span>
                {canAdd && r.catchup_first && <a className="btn btn-sm btn-primary" href={`/attendance?d=${r.catchup_first}`}>Fill now →</a>}</>}
              {canAdd && <>
                {r.needs_confirm && r.state !== "not_approved" && <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act("joiner_confirm", { p_invite: r.id }, `${r.name}: confirmed as joining ${proj?.name} ✓`)}>Confirm joined</button>}
                {(r.state === "link_sent" || r.state === "expired" || r.state === "sent_back") && <button className="btn btn-sm" disabled={busy} onClick={() => reshare(r)}>{r.state === "expired" ? "New link" : "Share again"}</button>}
                {(r.state === "link_sent" || r.state === "expired") && <button className="btn btn-sm" disabled={busy} onClick={() => confirm(`Remove ${r.name}? Use this if they were added by mistake or did not come.`) && act("joiner_cancel", { p_invite: r.id }, `${r.name} removed.`)}>Remove</button>}
              </>}</div>
            </li>))}</ul>}
        <p className="text-[11px] text-slate-400">Approved and not-approved joiners leave this list 2 days after the office decides. Approved joiners appear on the attendance sheet from their joining date. If they were approved after joining, their days so far stay open to fill (attendance and meals) for 3 days: the catch-up.</p>
      </section>}

      {(admin || role === "staff" || role === "viewer") && <CatchupGaps />}
      {(admin || role === "staff" || role === "viewer") && <ToApprove admin={admin} projects={projects} onChanged={load} />}
    </div>
  );
}

// The site's joining link, shown as a QR to print and put up at the site office. One per project; a new link stops the old one.
function SiteLink({ pid, project, canEdit, onError }: { pid: string; project: string; canEdit: boolean; onError: (m: string) => void }) {
  const [token, setToken] = useState<string | null | undefined>(undefined); const [qr, setQr] = useState(""); const [open, setOpen] = useState(false);
  const run = async (action: string) => { const { data, error } = await supabase().rpc("join_link_for", { p_project: pid, p_action: action }); if (error) { onError(error.message); return; } setToken((data as string | null) ?? null); };
  useEffect(() => { setToken(undefined); run("get"); }, [pid]);   // eslint-disable-line react-hooks/exhaustive-deps
  const url = token ? `${location.origin}/join/${token}` : "";
  useEffect(() => { if (!url) { setQr(""); return; } QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr("")); }, [url]);
  function print() {
    const w = window.open("", "_blank"); if (!w) return;
    w.document.write(`<!doctype html><title>Join ${project}</title><body style="font-family:Arial;text-align:center;padding:40px"><h1 style="margin:0">Joining ${project}?</h1><p style="font-size:20px">Scan this with your phone camera and fill in your details.<br>नौकरी के लिए यह QR स्कैन करें और अपनी जानकारी भरें।</p><img src="${qr}" style="width:360px;height:360px"><p style="font-size:13px;color:#555">${url}</p><script>onload=()=>print()</script></body>`);
    w.document.close();
  }
  if (token === undefined) return null;
  return (
    <section className="card space-y-2" data-site-link>
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-medium">Site joining link (QR)</h2><span className={`rounded-full px-2 py-0.5 text-[11px] ${token ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{token ? "on" : "off"}</span>
        {token && <button className="text-xs text-blue-700 underline ml-auto" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show the QR"}</button>}</div>
      <p className="text-xs text-slate-500">Put the QR up at the site office: anyone joining scans it, enters their name, phone and joining date, and fills in their details. You then confirm they joined; the office approves. At most 40 a day.</p>
      {canEdit && !token && <button className="btn" onClick={() => run("on")}>Turn on the site link</button>}
      {token && open && <div className="flex flex-wrap items-start gap-4">
        {qr && <img src={qr} alt={`QR to join ${project}`} className="w-48 h-48 rounded-lg border border-slate-200" />}
        <div className="space-y-2 min-w-0 flex-1"><input readOnly className="inp !text-xs" value={url} onFocus={(e) => e.target.select()} aria-label="Site link" />
          <div className="flex flex-wrap gap-2"><button className="btn" onClick={print}>Print the QR</button><button className="btn" onClick={() => navigator.clipboard.writeText(url).catch(() => {})}>Copy link</button>
            {canEdit && <><button className="btn" onClick={() => confirm("Make a new link? The old QR stops working.") && run("new")}>New link</button><button className="btn btn-danger" onClick={() => confirm("Turn the site link off? The QR stops working.") && run("off")}>Turn off</button></>}</div></div>
      </div>}
    </section>
  );
}

// The Admin's queue: joiners who filled in their details, across projects. Operations and Viewers see it without the buttons.
function ToApprove({ admin, projects, onChanged }: { admin: boolean; projects: Proj[]; onChanged: () => void }) {
  const [list, setList] = useState<Pending[] | null>(null); const [open, setOpen] = useState<string | null>(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await supabase().from("form_invites").select("id, status, source, project_id, submission, files, submitted_at, confirmed_at, employees(full_name, phone, designation, join_date)")
      .in("source", ["supervisor", "site_link"]).in("status", ["submitted", "applied"]).is("decided_at", null).order("submitted_at");
    if (error) { setErr(/source|decided_at|schema cache/i.test(error.message) ? "" : error.message); setList([]); return; } setList((data ?? []) as unknown as Pending[]);
  }, []);
  useEffect(() => { load(); }, [load]);
  const pname = useMemo(() => (id: string) => projects.find((p) => p.id === id)?.name ?? "", [projects]);
  async function act(fn: string, args: Record<string, unknown>, done: string) { setErr(""); setMsg(""); setBusy(true); const { error } = await supabase().rpc(fn, args); setBusy(false); if (error) { setErr(error.message); return; } setMsg(done); setOpen(null); await load(); onChanged(); }
  if (list === null || (!list.length && !err)) return null;
  return (
    <section className="card space-y-2 border-sky-200" data-to-approve>
      <h2 className="font-medium">To approve · {list.length}</h2>
      {err && <p className="warn">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}
      <ul className="divide-y divide-slate-100">{list.map((x) => { const e = x.employees; const isOpen = open === x.id; const unconfirmed = x.source === "site_link" && !x.confirmed_at; return (<Fragment key={x.id}>
        <li className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1"><div className="font-medium">{e?.full_name}</div><div className="text-xs text-slate-500">{pname(x.project_id)} · {e?.designation || "trade not given"} · joins {dmy(e?.join_date ?? null)} · filled {dmy(x.submitted_at)}{x.source === "site_link" ? " · site link" : ""}</div>
            {unconfirmed && <div className="text-xs text-amber-800">The site has not confirmed this person joined yet.</div>}</div>
          <button className="btn btn-sm" onClick={() => setOpen(isOpen ? null : x.id)}>{isOpen ? "Hide" : "Review"}</button>
        </li>
        {isOpen && <li className="pb-3 space-y-2">
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 text-sm">{Object.entries(x.submission).map(([k, v]) => <div key={k} className="flex gap-2"><span className="w-44 shrink-0 text-slate-500">{LABEL[k] ?? k}</span><span className="break-words min-w-0">{v}</span></div>)}</div>
          <div className="flex flex-wrap gap-2">{Object.entries(x.files).map(([d, p]) => <a key={d} className="btn btn-sm" href={`/api/docs/view?path=${encodeURIComponent(p)}`} target="_blank" rel="noreferrer">📄 {DOC[d] ?? d}</a>)}{!Object.keys(x.files).length && <span className="text-xs text-amber-800">No documents uploaded.</span>}</div>
          {admin ? <div className="flex flex-wrap gap-2">
            {unconfirmed && <button className="btn" disabled={busy} onClick={() => act("joiner_confirm", { p_invite: x.id }, "Confirmed as joined ✓")}>Confirm joined</button>}
            <button className="btn btn-primary" disabled={busy || unconfirmed} onClick={() => confirm(`Approve ${e?.full_name}? Their details and documents go on their record and they appear on ${pname(x.project_id)}'s attendance from ${dmy(e?.join_date ?? null)}.${e?.join_date && e.join_date < istToday() ? `\n\n${dmy(e.join_date)} to yesterday are probably locked already: the site can fill their attendance and meals for those days for 3 days (catch-up).` : ""}`) && act("joiner_approve", { p_invite: x.id }, `${e?.full_name} approved ✓ On the attendance from ${dmy(e?.join_date ?? null)}.`)}>Approve</button>
            <button className="btn" disabled={busy} onClick={() => { const n = prompt("What should they correct? They see this on their link."); if (n?.trim()) act("joiner_send_back", { p_invite: x.id, p_note: n.trim() }, "Sent back ✓ The supervisor can share the link again."); }}>Send back</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => { const n = prompt("Why not? (kept on their record)"); if (n !== null) act("joiner_reject", { p_invite: x.id, p_reason: n }, `${e?.full_name}: not approved.`); }}>Not approved</button>
          </div> : <p className="text-xs text-slate-500">Only the Admin approves joiners.</p>}
        </li>}</Fragment>); })}</ul>
    </section>
  );
}

// The Admin's reminder: new joiners whose catch-up closed with days still not marked (they count as unpaid in payroll until someone fills them).
function CatchupGaps() {
  const [list, setList] = useState<{ employee_id: string; name: string; project: string; from_date: string; to_date: string; closed: string; blank: number }[]>([]);
  useEffect(() => { (async () => { const { data, error } = await supabase().rpc("catchup_gaps"); if (!error) setList((data ?? []) as typeof list); })(); }, []);
  if (!list.length) return null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-1 text-sm text-amber-900" data-catchup-gaps>
      <div className="font-medium">Catch-up closed with days not filled</div>
      {list.map((g) => <div key={g.employee_id + g.closed}>• {g.name} ({g.project}): {g.blank} day{g.blank === 1 ? "" : "s"} between {dmy(g.from_date)} and {dmy(g.to_date)} not marked. They count as unpaid in payroll. <a className="underline" href={`/attendance?d=${g.from_date}`}>Open the day</a> and use “Let someone edit this day”, or mark them yourself.</div>)}
    </section>
  );
}
