"use client";
import { useEffect, useMemo, useState } from "react";
import { openViewer } from "@/lib/viewer";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { BLANK_ITEM, COST_MODES, basisOf, emptyQuote, inr, itemAmount, quoteRef, totals, type CostMode, type QBasis, type QItem, type QLib, type Quote } from "@/lib/quote";
import { fmtDateLong } from "@/lib/format";
import PromptDialog, { type PromptSpec } from "@/components/PromptDialog";
import { todayISO } from "@/lib/format";
import { useRole } from "@/lib/roles";
import { swrDrop } from "@/lib/swr";
import type { Client } from "@/lib/invoice";
import type { Project } from "@/lib/types";
import LineList from "./LineList";
import UnitSelect from "./UnitSelect";
import { PageLoader } from "@/components/Loader";

const COLS = ["client_name", "client_short", "client_address", "kind_attn", "subject", "intro", "quote_date", "items", "show_total", "show_gst", "notes", "terms", "include_scope", "scope", "client_supply", "our_supply", "signatory", "client_id", "project_id"] as const;
// saved only once 2026-12-quotation-pricing.sql is run (supplied by the client, at our cost); before that the section is hidden
const COST_COLS = ["client_cost", "client_cost_mode"] as const;
let costReady = false;
const pick = (q: Quote) => Object.fromEntries([...COLS, ...(costReady ? COST_COLS : [])].map((k) => [k, (q as any)[k]]));
const BASES: { key: QBasis; label: string; hint: string }[] = [
  { key: "qty", label: "Fixed quantity", hint: "Quantity × rate, in the total." },
  { key: "rate", label: "Unit rate, quantity by client", hint: "No quantity: prints “As advised by client” and “At actuals”, and is not in the total." },
  { key: "lump", label: "Lump sum", hint: "One amount for the line." },
];
const tagOf = (it: QItem) => it.desc.split("\n")[0].trim();

export default function QuoteEditor({ id }: { id: string }) {
  const router = useRouter(); const isNew = id === "new"; const { admin } = useRole();
  const [clients, setClients] = useState<Client[]>([]); const [projects, setProjects] = useState<Project[]>([]); const [wo, setWo] = useState<{ id: string; wo_no: string } | null>(null);
  const [q, setQ] = useState<Quote | null>(null); const [lib, setLib] = useState<QLib[]>([]); const [busy, setBusy] = useState(""); const [msg, setMsg] = useState(""); const [dirty, setDirty] = useState(false); const [tag, setTag] = useState("");
  // changing an issued quotation (2026-12-quotation-revise.sql): the versions issued before, the quotations that supersede this one, and the reason prompt
  const [hasCost, setHasCost] = useState(false);
  const [revs, setRevs] = useState<{ id: string; revision: number; reason: string; revised_at: string }[]>([]); const [later, setLater] = useState<{ id: string; ref_no: string | null; status: string }[]>([]); const [dlg, setDlg] = useState<PromptSpec | null>(null);
  const loadHistory = async (qid: string) => { const sb = supabase(); const [r, n] = await Promise.all([sb.from("quotation_revisions").select("id,revision,reason,revised_at").eq("quotation_id", qid).order("revision"), sb.from("quotations").select("id,ref_no,status").eq("supersedes_id", qid)]);
    setRevs(r.error ? [] : ((r.data || []) as typeof revs)); setLater(n.error ? [] : ((n.data || []) as typeof later)); };   // (before the migration: none)
  const loadLib = async () => { const { data } = await supabase().from("quote_library").select("*").eq("active", true).order("sort_order"); setLib((data || []) as QLib[]); return (data || []) as QLib[]; };
  useEffect(() => { (async () => {
    const l = await loadLib();
    const sb = supabase(); const [c, p, probe] = await Promise.all([sb.from("clients").select("*").eq("active", true).order("name"), sb.from("projects").select("*").eq("status", "active").order("name"), sb.from("quotations").select("client_cost").limit(1)]); setClients((c.data || []) as Client[]); setProjects((p.data || []) as Project[]);
    costReady = !probe.error; setHasCost(costReady);
    if (!isNew) { const { data: w } = await sb.from("work_orders").select("id,wo_no").eq("quotation_id", id).limit(1); setWo((w as any)?.[0] ?? null); }   // staff cannot see work orders, so this stays empty for them
    if (isNew) { const e = emptyQuote(todayISO()); e.client_supply = l.filter((x) => x.kind === "client_supply" && x.default_on).map((x) => x.body); e.our_supply = l.filter((x) => x.kind === "our_supply" && x.default_on).map((x) => x.body); e.notes = l.filter((x) => x.kind === "note" && x.default_on).map((x) => x.body); e.client_cost = l.filter((x) => x.kind === "client_cost" && x.default_on).map((x) => x.body); setQ(e); return; }
    const { data, error } = await supabase().from("quotations").select("*").eq("id", id).single();
    if (error || !data) { setMsg(error?.message || "Quotation not found"); return; } setQ(data as Quote); loadHistory(id);
  })(); }, [id]);
  const tags = useMemo(() => [...new Set(lib.filter((l) => l.kind === "scope" && l.tag).map((l) => l.tag!))], [lib]);
  useEffect(() => { if (!tag && tags.length) setTag(tags[0]); }, [tags]);
  if (!q) return msg ? <p className="warn">{msg}</p> : <PageLoader />;
  const locked = q.status === "issued"; const t = totals(q.items);
  const set = <K extends keyof Quote>(k: K, v: Quote[K]) => { setQ((p) => ({ ...p!, [k]: v })); setDirty(true); };
  const setItem = (i: number, p: Partial<QItem>) => set("items", q.items.map((x, j) => (j === i ? { ...x, ...p, ...(p.basis ? { lump: p.basis === "lump" } : {}) } : x)));   // lump kept in step: a work order made from the quotation reads it
  const presets = lib.filter((l) => l.kind === "payment_terms");

  async function save(nav = true): Promise<string | null> {
    if (!q!.client_name.trim()) { setMsg("Enter the client's name first."); return null; }
    setBusy("save"); setMsg("");
    const row = { ...pick(q!), updated_at: new Date().toISOString() };
    const res = q!.id ? await supabase().from("quotations").update(row).eq("id", q!.id).select().single() : await supabase().from("quotations").insert(row).select().single();
    setBusy("");
    if (res.error) { setMsg(res.error.message + " — has the quotations SQL migration been run?"); return null; }
    swrDrop("quotations"); setQ(res.data as Quote); setDirty(false); setMsg("Saved ✓");
    await linkProjectToClient(q!.client_id, q!.project_id);
    if (isNew && nav) router.replace(`/quotations/${res.data.id}`);
    return res.data.id;
  }
  /** A project picked for a client that has none yet becomes that client's project. */
  async function linkProjectToClient(cid?: string | null, pid?: string | null) {
    const pr = projects.find((x) => x.id === pid); if (!cid || !pr || pr.client_id) return;
    const { error } = await supabase().from("projects").update({ client_id: cid }).eq("id", pr.id); if (!error) setProjects((ps) => ps.map((x) => (x.id === pr.id ? { ...x, client_id: cid } : x)));
  }
  function pickClient(cid: string) {
    const c = clients.find((x) => x.id === cid);
    setQ((p) => { const n: Quote = { ...p!, client_id: cid || null }; if (c && p!.status !== "issued") { n.client_name = c.name; n.client_short = c.short_name || n.client_short; n.client_address = c.address || n.client_address; } const pr = projects.find((x) => x.id === n.project_id); if (pr?.client_id && cid && pr.client_id !== cid) n.project_id = null; return n; }); setDirty(true);
  }
  async function saveLink() {   // for an issued quotation: only the links change, not the text that was issued
    setBusy("link"); const { error } = await supabase().from("quotations").update({ client_id: q!.client_id ?? null, project_id: q!.project_id ?? null }).eq("id", q!.id); setBusy("");
    if (error) { setMsg(error.message + " — has the client / project links SQL migration been run?"); return; } await linkProjectToClient(q!.client_id, q!.project_id); swrDrop("quotations", "projects", "clients"); setMsg("Linked ✓");
  }
  async function preview() {
    setBusy("preview"); setMsg("");
    const r = await fetch("/api/quotations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quote: q }) }); setBusy("");
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).error || "Preview failed"); return; }
    openViewer({ src: URL.createObjectURL(await r.blob()), kind: "pdf", name: "Quotation preview.pdf" });
  }
  async function word() {   // an editable Word copy laid out like the PDF: the issued text, or for a draft exactly what is on screen
    setBusy("word"); setMsg("");
    const r = locked ? await fetch(`/api/quotations/${q!.id}/docx`) : await fetch("/api/quotations?format=docx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quote: q }) });
    setBusy("");
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).error || "Word export failed"); return; }
    const cd = r.headers.get("Content-Disposition") || "", m = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = m ? decodeURIComponent(m[1]) : "Quotation.docx";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function issue() {
    if (!q!.items.some((i) => i.desc.trim())) { setMsg("Add at least one line item with a description."); return; }
    if (!confirm(q!.ref_no ? `Issue ${q!.ref_no} again as Rev. ${q!.revision ?? 1}? It keeps its number.` : "Issue this quotation? It gets the next reference number and is then locked. To change it later you revise it (same number) or rework it as a new quotation.")) return;
    const sid = await save(false); if (!sid) return;
    setBusy("issue");
    const r = await fetch("/api/quotations/issue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: sid }) }); const j = await r.json(); setBusy("");
    if (!r.ok) { setMsg(j.error || "Failed"); return; }
    swrDrop("quotations"); setQ({ ...q!, id: sid, status: "issued", ref_no: j.ref_no }); setDirty(false); setMsg(`Issued ${quoteRef({ ref_no: j.ref_no, status: "issued", revision: q!.revision })}`); loadHistory(sid); openViewer({ src: `/api/quotations/${sid}/pdf` }); if (isNew) router.replace(`/quotations/${sid}`);
  }
  async function duplicate() {
    setBusy("dup");
    const { data, error } = await supabase().from("quotations").insert({ ...pick(q!), quote_date: todayISO(), status: "draft" }).select("id").single(); setBusy(""); swrDrop("quotations");
    if (error) { setMsg(error.message); return; } router.push(`/quotations/${data.id}`);
  }
  const reloadQuote = async () => { const { data } = await supabase().from("quotations").select("*").eq("id", q!.id!).single(); if (data) { setQ(data as Quote); setDirty(false); } await loadHistory(q!.id!); swrDrop("quotations"); };
  /** Small changes under the same number: the issued version is kept, and this becomes a draft again, to be issued as the next revision. */
  async function revise() {
    const why = await new Promise<string | null>((res) => setDlg({ title: `Revise ${q!.ref_no}`, label: "What is changing (kept on record)", hint: "For small changes. The quotation keeps its number and is issued again as the next revision (Rev. 1, Rev. 2…). The version issued before is kept, and you can discard the revision to put it back. For an offer redone as a whole, use Rework as a new quotation.", confirmLabel: "Revise", validate: (v) => (v.length < 3 ? "Say what is changing, e.g. “Rate for item 2 corrected”" : null), resolve: (x) => { setDlg(null); res(x); } }));
    if (!why) return; setBusy("revise"); setMsg("");
    const { data, error } = await supabase().rpc("quotation_reopen", { p_id: q!.id, p_reason: why }); setBusy("");
    if (error) { setMsg(/quotation_reopen|schema cache|does not exist/i.test(error.message) ? "Revising needs the 2026-12-quotation-revise.sql migration." : error.message); return; }
    await reloadQuote(); setMsg(`Make the changes, then issue it again as Rev. ${data}.`);
  }
  async function discardRevision() {
    if (!confirm(`Discard this revision? ${q!.ref_no} goes back to the version that was issued${Number(q!.revision) > 1 ? ` (Rev. ${Number(q!.revision) - 1})` : ""}, and the changes made since are lost.`)) return;
    setBusy("discard"); setMsg(""); const { error } = await supabase().rpc("quotation_restore", { p_id: q!.id }); setBusy("");
    if (error) { setMsg(error.message); return; } await reloadQuote(); setMsg("The issued version is back.");
  }
  /** The whole offer redone: a new quotation with its own number, which says which quotation it supersedes. */
  async function rework() {
    if (!confirm(`Rework ${q!.ref_no} as a new quotation? A new draft is started from it. When issued it gets its own number and prints that it supersedes ${q!.ref_no}, which stays on record as it is.`)) return;
    setBusy("rework");
    const { data, error } = await supabase().from("quotations").insert({ ...pick(q!), quote_date: todayISO(), status: "draft", supersedes_id: q!.id, supersedes_ref: quoteRef({ ref_no: q!.ref_no, status: "issued", revision: q!.revision }), supersedes_date: q!.quote_date }).select("id").single(); setBusy(""); swrDrop("quotations");
    if (error) { setMsg(/supersedes/i.test(error.message) ? "Reworking needs the 2026-12-quotation-revise.sql migration." : error.message); return; } router.push(`/quotations/${data.id}`);
  }
  async function remove() { if (!q!.id || !confirm("Delete this draft?")) return; await supabase().from("quotations").delete().eq("id", q!.id); swrDrop("quotations"); router.push("/quotations"); }
  const clientSelect = <div><label className="lbl">Client (from your client list)</label><select className="inp" value={q.client_id ?? ""} onChange={(e) => pickClient(e.target.value)}><option value="">Not linked / other</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><p className="text-xs text-slate-500 mt-1">Not listed? <Link className="underline" href="/clients" target="_blank">Add the client</Link>, then reload this page.</p></div>;
  const mine = projects.filter((p) => !q.client_id || p.client_id === q.client_id), free = q.client_id ? projects.filter((p) => !p.client_id) : [];
  const projectSelect = <div><label className="lbl">Project</label><select className="inp" value={q.project_id ?? ""} onChange={(e) => set("project_id", e.target.value || null)}><option value="">Not linked yet</option>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}{p.location ? ` — ${p.location}` : ""}</option>)}{free.length > 0 && <optgroup label="Not linked to a client yet (picking one links it to this client)">{free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.location ? ` — ${p.location}` : ""}</option>)}</optgroup>}</select></div>;
  const payRow = q.terms.findIndex((x) => /payment/i.test(x.label));
  const setTerm = (i: number, p: Partial<{ label: string; value: string }>) => set("terms", q.terms.map((x, j) => (j === i ? { ...x, ...p } : x)));

  return (
    <div className="space-y-4">
      <PromptDialog spec={dlg} />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">{q.ref_no ? `Quotation ${q.ref_no.split("/").pop()}` : "New quotation"}</h1>
        <span className={`text-xs rounded-full px-2 py-0.5 ${locked ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>{locked ? `Issued · ${quoteRef(q)}` : q.ref_no ? `Revision ${q.revision ?? 1} in progress · ${q.ref_no}` : "Draft"}</span>
        {later.filter((n) => n.status === "issued").map((n) => <Link key={n.id} href={`/quotations/${n.id}`} className="text-xs rounded-full px-2 py-0.5 bg-slate-100 text-slate-700 underline">Superseded by {n.ref_no}</Link>)}
        {locked && <p className="text-sm text-slate-500 w-full">An issued quotation is locked. For small changes use <b>Revise</b>: it keeps its number and is issued again as the next revision. For an offer redone as a whole use <b>Rework as a new quotation</b>: it gets a new number and says which quotation it supersedes.</p>}
        {!locked && q.ref_no && <p className="w-full rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-quote-revising>Being revised. Make the changes and <b>Issue</b>: it goes out again as <b>{q.ref_no} Rev. {q.revision ?? 1}</b>. Until then the client has the version issued before, which is kept. <b>Discard this revision</b> puts that version back.</p>}
        {q.supersedes_ref && <p className="w-full text-sm text-slate-600">Supersedes {q.supersedes_id ? <Link className="underline text-blue-700" href={`/quotations/${q.supersedes_id}`}>{q.supersedes_ref}</Link> : q.supersedes_ref}{q.supersedes_date ? ` dated ${fmtDateLong(q.supersedes_date)}` : ""}. This is printed on the quotation.</p>}
        {revs.length > 0 && <ul className="w-full text-xs text-slate-600 space-y-0.5" data-quote-history>{revs.map((r) => <li key={r.id}>{fmtDateLong(r.revised_at.slice(0, 10))}: {r.revision === 0 ? "the quotation as first issued" : `Rev. ${r.revision}`} was revised{r.reason ? ` · ${r.reason}` : ""}
          <button type="button" className="ml-2 underline text-blue-700" title="The quotation exactly as it was issued then" onClick={() => openViewer({ src: `/api/quotations/${q.id}/pdf?rev=${r.revision}`, kind: "pdf", name: `${q.ref_no}${r.revision > 0 ? ` Rev. ${r.revision}` : " as first issued"}.pdf` })}>View that version</button></li>)}</ul>}
        {locked && (wo ? <p className="text-sm w-full"><span className="rounded-full bg-green-50 text-green-800 text-xs px-2 py-0.5 mr-2">Won</span><Link className="underline text-blue-700" href={`/work-orders/${wo.id}`}>Work order {wo.wo_no}</Link></p> : admin && <div className="w-full flex flex-wrap items-center gap-2"><Link className="btn btn-primary" href={`/work-orders/new?quotation=${q.id}`}>Create work order from this quotation</Link><span className="text-xs text-slate-500">Use it when the client sends their PO or work order.</span></div>)}
      </div>
      {locked && <div className="card space-y-2 fade-in"><h3 className="font-semibold">Client and project</h3>
        <div className="grid gap-3 sm:grid-cols-2">{clientSelect}{projectSelect}</div>
        <button className="btn btn-sm" disabled={busy === "link"} onClick={saveLink}>Save link</button><p className="text-xs text-slate-500">Only the link is saved. The wording that was issued stays as it is.</p></div>}
      <fieldset disabled={locked} className="space-y-4 min-w-0">
        <div className="card space-y-3">
          <h3 className="font-semibold">Client &amp; subject</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {!locked && <>{clientSelect}{projectSelect}</>}
            <div><label className="lbl">Client name</label><input className="inp" value={q.client_name} onChange={(e) => set("client_name", e.target.value)} placeholder="Man Industries (India) Ltd," /></div>
            <div><label className="lbl">Short name <span className="font-normal text-slate-400">(used where the wording says {"{{client}}"})</span></label><input className="inp" value={q.client_short} onChange={(e) => set("client_short", e.target.value)} placeholder="MAN Industries" /></div>
            <div className="sm:col-span-2"><label className="lbl">Address</label><textarea className="inp" rows={3} value={q.client_address} onChange={(e) => set("client_address", e.target.value)} /></div>
            <div><label className="lbl">Kind attention</label><input className="inp" value={q.kind_attn} onChange={(e) => set("kind_attn", e.target.value)} placeholder="Mr Rahul Singla" /></div>
            <div><label className="lbl">Date</label><input className="inp" type="date" value={q.quote_date} onChange={(e) => set("quote_date", e.target.value)} /></div>
            <div className="sm:col-span-2"><label className="lbl">Subject <span className="font-normal text-slate-400">(prints after “Subject:”)</span></label><textarea className="inp" rows={2} value={q.subject} onChange={(e) => set("subject", e.target.value)} placeholder="Quotation for Dismantling of Spiral-Welded Pipe Equipment at Unit - 3" /></div>
            <div><label className="lbl">Signed by</label><input className="inp" value={q.signatory} onChange={(e) => set("signatory", e.target.value)} /></div>
            <div><label className="lbl">Reference no.</label><input className="inp" disabled value={q.ref_no || "Assigned when issued"} /></div>
          </div>
          <details><summary className="text-xs text-blue-700 cursor-pointer">Cover-letter paragraph</summary><textarea className="inp mt-2" rows={4} value={q.intro} onChange={(e) => set("intro", e.target.value)} /></details>
        </div>

        <div className="card space-y-3">
          <h3 className="font-semibold">Line items</h3>
          {q.items.map((it, i) => (
            <div key={i} className="rounded-lg border border-slate-200 p-3 space-y-2">
              <div className="flex items-start gap-2"><span className="text-xs text-slate-400 pt-2.5 w-4">{i + 1}</span><textarea className="inp flex-1" rows={2} placeholder="Description" value={it.desc} onChange={(e) => setItem(i, { desc: e.target.value })} />
                {q.items.length > 1 && <button type="button" className="btn btn-danger !px-2" onClick={() => set("items", q.items.filter((_, j) => j !== i))} aria-label="Remove item">✕</button>}</div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How this line is priced">{BASES.map((b) => <button key={b.key} type="button" role="radio" aria-checked={basisOf(it) === b.key} title={b.hint} className={`chip ${basisOf(it) === b.key ? "chip-on" : ""}`} onClick={() => setItem(i, { basis: b.key })}>{b.label}</button>)}</div>
              <div className="grid gap-2 grid-cols-2 sm:grid-cols-5 items-end">
                {basisOf(it) === "lump" ? <div className="col-span-2 sm:col-span-4"><label className="lbl">Lump-sum amount (₹)</label><input className="inp" inputMode="decimal" value={it.amount} onChange={(e) => setItem(i, { amount: e.target.value })} /></div> : <>
                  {basisOf(it) === "qty" ? <div><label className="lbl">Quantity</label><input className="inp" inputMode="decimal" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} /></div>
                    : <div><div className="lbl">Quantity</div><div className="text-sm text-slate-500 py-2">As advised by client</div></div>}
                  <div><label className="lbl">Unit</label><UnitSelect value={it.unit} onChange={(u) => setItem(i, { unit: u })} /></div>
                  <div><label className="lbl">Rate per unit (₹)</label><input className="inp" inputMode="decimal" value={it.rate} onChange={(e) => setItem(i, { rate: e.target.value })} /></div>
                  <div><label className="lbl">Qty remark</label><input className="inp" value={it.note} onChange={(e) => setItem(i, { note: e.target.value })} placeholder="(approx.) plus or minus 10%" /></div></>}
                <div className="text-sm"><div className="lbl">Amount</div><div className="font-semibold py-2">{basisOf(it) === "rate" ? <span className="text-slate-500 font-normal">At actuals</span> : `₹${inr(itemAmount(it))}`}</div></div>
              </div>
              <details className="rounded-lg border border-slate-200" open={!!(it.includes?.length || it.excludes?.length)}>
                <summary className="px-3 py-2 text-sm text-blue-800 cursor-pointer">What this line includes and excludes ({it.includes?.length ?? 0} / {it.excludes?.length ?? 0})</summary>
                <div className="p-3 space-y-3">
                  {!tagOf(it) && <p className="text-xs text-slate-500">Write the description first: library lines are filed under it.</p>}
                  <div><div className="lbl">Includes <span className="font-normal text-slate-400">(prints under the description, “Includes: …”)</span></div><LineList kind="item_includes" tag={tagOf(it)} value={it.includes ?? []} onChange={(v) => setItem(i, { includes: v })} lib={lib} reload={loadLib} placeholder="Something this line includes…" /></div>
                  <div><div className="lbl">Excludes</div><LineList kind="item_excludes" tag={tagOf(it)} value={it.excludes ?? []} onChange={(v) => setItem(i, { excludes: v })} lib={lib} reload={loadLib} placeholder="Something this line does not include…" /></div>
                </div>
              </details>
            </div>))}
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" className="btn" onClick={() => set("items", [...q.items, { ...BLANK_ITEM }])}>+ Add item</button>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={q.show_total} onChange={(e) => set("show_total", e.target.checked)} />Show total</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={q.show_gst} onChange={(e) => set("show_gst", e.target.checked)} />Show GST 18% &amp; grand total</label>
            <span className="text-sm text-slate-500 sm:ml-auto">{t.rateOnly.length ? "Total of fixed-quantity items" : "Total"} ₹{inr(t.total)}{q.show_gst ? ` · with GST ₹${inr(t.grand)}` : ""}</span>
          </div>
        </div>

        <div className="card space-y-3"><h3 className="font-semibold">Notes</h3><LineList kind="note" value={q.notes} onChange={(v) => set("notes", v)} lib={lib} reload={loadLib} placeholder="Write a note for this quotation…" /></div>

        <div className="card space-y-3">
          <h3 className="font-semibold">Terms &amp; conditions</h3>
          {presets.length > 0 && <div className="flex flex-wrap items-center gap-2"><label className="lbl !mb-0">Payment terms preset</label>
            <select className="inp !w-auto max-w-full" value="" onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (!p) return; if (payRow >= 0) setTerm(payRow, { value: p.body }); else set("terms", [...q.terms, { label: "Payment Terms", value: p.body }]); }}><option value="">Choose…</option>{presets.map((p) => <option key={p.id} value={p.id}>{p.body.replace(/\n/g, " · ").slice(0, 70)}</option>)}</select></div>}
          {q.terms.map((tm, i) => (
            <div key={i} className="flex items-start gap-2"><input className="inp !w-32 sm:!w-44 shrink-0" value={tm.label} onChange={(e) => setTerm(i, { label: e.target.value })} /><textarea className="inp flex-1 min-w-0" rows={Math.max(1, tm.value.split("\n").length)} value={tm.value} onChange={(e) => setTerm(i, { value: e.target.value })} /><button type="button" className="btn btn-danger !px-2" onClick={() => set("terms", q.terms.filter((_, j) => j !== i))} aria-label="Remove term">✕</button></div>))}
          <button type="button" className="btn" onClick={() => set("terms", [...q.terms, { label: "", value: "" }])}>+ Add term</button>
        </div>

        <div className="card space-y-3">
          <div className="flex flex-wrap items-center gap-3"><h3 className="font-semibold">Scope of work</h3><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={q.include_scope} onChange={(e) => set("include_scope", e.target.checked)} />Include a scope-of-work page</label></div>
          {q.include_scope && <>
            <div className="flex flex-wrap items-center gap-2"><label className="lbl !mb-0">Job type</label>
              <input className="inp !w-auto min-w-56" list="scope-tags" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="e.g. Press ram cylinder overhaul" /><datalist id="scope-tags">{tags.map((x) => <option key={x} value={x} />)}</datalist>
              <span className="text-xs text-slate-400">Filters the library below, and new lines you save are filed under it.</span></div>
            <LineList kind="scope" tag={tag} value={q.scope} onChange={(v) => set("scope", v)} lib={lib} reload={loadLib} placeholder="Write a scope-of-work step…" /></>}
        </div>

        <div className="card space-y-3"><h3 className="font-semibold">Client&apos;s scope</h3><LineList kind="client_supply" value={q.client_supply} onChange={(v) => set("client_supply", v)} lib={lib} reload={loadLib} placeholder="Something else the client should provide…" /></div>
        {hasCost ? <div className="card space-y-3"><h3 className="font-semibold">Supplied by the client, at our cost</h3>
          <p className="text-xs text-slate-500">Things the client supplies and we pay for, such as gas or the canteen.</p>
          <LineList kind="client_cost" value={q.client_cost ?? []} onChange={(v) => set("client_cost", v)} lib={lib} reload={loadLib} placeholder="Something the client supplies at our cost…" />
          <label className="block max-w-md"><span className="lbl">How the cost is settled</span><select className="inp" value={q.client_cost_mode ?? "either"} onChange={(e) => set("client_cost_mode", e.target.value as CostMode)}>{COST_MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label></div>
          : <div className="card"><h3 className="font-semibold">Supplied by the client, at our cost</h3><p className="text-sm text-slate-500">Needs the 2026-12-quotation-pricing.sql migration.</p></div>}
        <div className="card space-y-3"><h3 className="font-semibold">CIPCO&apos;s scope</h3><LineList kind="our_supply" value={q.our_supply} onChange={(v) => set("our_supply", v)} lib={lib} reload={loadLib} placeholder="Something else we provide…" /></div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3 sticky bottom-[var(--bottom-nav-h,0px)] z-10 border-t border-slate-200 bg-[#f6f7fb] py-3">
        {!locked && <button className="btn btn-primary" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Saving…" : "Save draft"}</button>}
        <button className="btn" disabled={!!busy} onClick={locked ? () => openViewer({ src: `/api/quotations/${q.id}/pdf` }) : preview}>{locked ? "View PDF" : busy === "preview" ? "Preparing…" : "Preview PDF"}</button>
        <button className="btn" disabled={!!busy} onClick={word} title="An editable Word file laid out like the PDF">{busy === "word" ? "Preparing…" : "Download Word"}</button>
        {!locked && <button className="btn" disabled={!!busy} onClick={issue}>{busy === "issue" ? "Issuing…" : "Issue (assign ref. no.)"}</button>}
        {locked && <button className="btn" disabled={!!busy} onClick={revise} data-quote-revise>{busy === "revise" ? "Opening…" : "Revise (same number)…"}</button>}
        {locked && <button className="btn" disabled={!!busy} onClick={rework} data-quote-rework>{busy === "rework" ? "Starting…" : "Rework as a new quotation…"}</button>}
        {q.id && <button className="btn" disabled={!!busy} onClick={duplicate} title="A plain copy, for another client or job. It does not refer to this quotation.">Duplicate</button>}
        {!locked && q.id && q.ref_no && <button className="btn btn-danger sm:ml-auto" disabled={!!busy} onClick={discardRevision}>Discard this revision</button>}
        {!locked && q.id && !q.ref_no && <button className="btn btn-danger sm:ml-auto" onClick={remove}>Delete draft</button>}
        {dirty && !locked && <span className="text-xs text-amber-700">Unsaved changes</span>}
        {msg && <span className="text-sm text-slate-600">{msg}</span>}
      </div>
    </div>
  );
}
