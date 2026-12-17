"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { istToday } from "@/lib/attendance";
import { forecast } from "@/lib/ppe";
import { dm, inr, q1, type Ppe } from "./usePpe";

// PPE requests and orders (2026-12-ppe.sql): the site asks (pre-filled with what is running low), an Admin approves (or trims, or turns it down),
// marks it ordered from a vendor with an expected date, and the bill received into PPE stock fills it (oldest request first). Requested → Approved →
// Ordered → Received, with the value at today's cost per unit.
type Row = { id: string; status: string; note: string; requested_by: string | null; requested_at: string; decided_at: string | null; decide_note: string; vendor_name: string; expected_on: string | null; ordered_at: string | null;
  line_id: string; item_id: string; qty_requested: number; qty_approved: number | null; qty_received: number };
type Req = Omit<Row, "line_id" | "item_id" | "qty_requested" | "qty_approved" | "qty_received"> & { lines: { line_id: string; item_id: string; req: number; app: number | null; got: number }[] };

export default function RequestsTab({ P, projectId }: { P: Ppe; projectId: string }) {
  const { admin, money } = useRole(); const today = istToday();   // money: values are hidden from site roles
  const [reqs, setReqs] = useState<Req[]>([]); const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [draft, setDraft] = useState<Record<string, string> | null>(null); const [note, setNote] = useState(""); const [trim, setTrim] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(async () => {
    const sb = supabase(); const [r, v] = await Promise.all([sb.rpc("ppe_request_list", { p_project: projectId, p_from: null }), admin ? sb.from("purchase_vendors").select("id, name").order("name") : Promise.resolve({ data: [] })]);
    const m = new Map<string, Req>(); ((r.data || []) as Row[]).forEach((x) => { const q = m.get(x.id) ?? { ...x, lines: [] }; q.lines.push({ line_id: x.line_id, item_id: x.item_id, req: Number(x.qty_requested), app: x.qty_approved === null ? null : Number(x.qty_approved), got: Number(x.qty_received) }); m.set(x.id, q); });
    setReqs([...m.values()]); setVendors(((v.data || []) as { id: string; name: string }[]));
  }, [projectId, admin]);
  useEffect(() => { load(); }, [load, P.stock]);
  const suggest = useMemo(() => Object.fromEntries(P.items.filter((i) => i.active).map((it) => { const s = P.stock.find((x) => x.item_id === it.item_id)?.ok ?? 0; const f = forecast(P.issues, it.item_id, s, today); return [it.item_id, f.reorder > 0 && f.weeksLeft !== null && P.policy && f.weeksLeft < P.policy.low_weeks ? String(f.reorder) : ""]; })), [P.items, P.stock, P.issues, P.policy, today]);
  const uc = (id: string) => P.stock.find((s) => s.item_id === id)?.unit_cost || P.itemMap.get(id)?.default_cost || 0;
  const stateOf = (r: Req) => (r.status === "ordered" && r.lines.every((l) => l.got >= (l.app ?? l.req)) ? "received" : r.status === "ordered" && r.lines.some((l) => l.got > 0) ? "part received" : r.status);
  const fail = (m: string) => { setErr(m); setOk(""); }; const done = (m: string) => { setOk(m); setErr(""); load(); };

  async function raise() {
    const lines = Object.entries(draft ?? {}).filter(([, q]) => Number(q) > 0).map(([item_id, q]) => ({ item_id, qty: Number(q) })); if (!lines.length) { fail("Enter how many of at least one item."); return; }
    setBusy("raise"); const { error } = await supabase().rpc("ppe_request_raise", { p_project: projectId, p_lines: lines, p_note: note.trim() }); setBusy("");
    if (error) fail(error.message); else { setDraft(null); setNote(""); done(admin ? "Request saved ✓ Approve it below." : "Request sent to the Admin ✓"); }
  }
  async function decide(r: Req, approve: boolean) {
    let n = ""; if (!approve) { const x = prompt("Why is it turned down?"); if (!x?.trim()) return; n = x.trim(); }
    const qty = Object.fromEntries(r.lines.map((l) => [l.line_id, trim[l.line_id] !== undefined && trim[l.line_id] !== "" ? Number(trim[l.line_id]) : l.req]));
    setBusy(r.id); const { error } = await supabase().rpc("ppe_request_decide", { p_id: r.id, p_approve: approve, p_qty: qty, p_note: n }); setBusy(""); if (error) fail(error.message); else done(approve ? "Approved ✓" : "Turned down ✓");
  }
  async function order(r: Req) {
    const names = vendors.map((v, i) => `${i + 1}. ${v.name}`).join("\n"); const a = prompt(`Ordered from which vendor? Type the number from the list, or a name.\n\n${names}`); if (!a?.trim()) return;
    const v = vendors[Number(a) - 1]; const exp = prompt("Expected on (YYYY-MM-DD, optional):", "") ?? "";
    setBusy(r.id); const { error } = await supabase().rpc("ppe_request_order", { p_id: r.id, p_vendor: v?.id ?? null, p_vendor_name: v ? v.name : a.trim(), p_expected: /^\d{4}-\d{2}-\d{2}$/.test(exp.trim()) ? exp.trim() : null }); setBusy("");
    if (error) fail(error.message); else done("Marked ordered ✓ When the bill is recorded in Purchases, add its PPE lines to stock (Stock tab): they fill this request.");
  }
  async function cancel(r: Req) { const x = prompt("Cancel this request? Reason:"); if (x === null) return; setBusy(r.id); const { error } = await supabase().rpc("ppe_request_cancel", { p_id: r.id, p_reason: x.trim() }); setBusy(""); if (error) fail(error.message); else done("Cancelled ✓"); }

  const STATE: Record<string, string> = { requested: "bg-amber-100 text-amber-900", approved: "bg-sky-100 text-sky-800", ordered: "bg-violet-100 text-violet-800", "part received": "bg-violet-100 text-violet-800", received: "bg-emerald-100 text-emerald-800", rejected: "bg-slate-100 text-slate-500", cancelled: "bg-slate-100 text-slate-500" };
  return (
    <div className="space-y-4" data-ppe-requests>
      {P.canIssue && <div className="card space-y-2">
        {!draft ? <div className="flex flex-wrap items-center gap-2"><span className="flex-1 text-sm text-slate-600">{Object.values(suggest).some(Boolean) ? `Running low: ${P.items.filter((i) => suggest[i.item_id]).map((i) => `${i.label} (~${suggest[i.item_id]})`).join(", ")}.` : "Need more PPE at this site?"}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDraft({ ...suggest })}>Raise a PPE request</button></div>
          : <>
            <h3 className="font-semibold">PPE request</h3>
            <p className="text-xs text-slate-500">Filled in with about 4 weeks of use for what is running low. Change anything.</p>
            <div className="grid gap-2 sm:grid-cols-3">{P.items.filter((i) => i.active).map((i) => <label key={i.item_id} className="text-sm flex items-center gap-2"><span className="flex-1">{i.label}</span><input className="inp !w-20" inputMode="decimal" value={draft[i.item_id] ?? ""} onChange={(e) => setDraft({ ...draft, [i.item_id]: e.target.value })} /></label>)}</div>
            <input className="inp" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy === "raise"} onClick={raise}>Send</button><button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>Cancel</button></div>
          </>}
      </div>}
      {!reqs.length ? <p className="card text-sm text-slate-500">No PPE requests yet.</p> : reqs.map((r) => { const st = stateOf(r); const val = r.lines.reduce((t, l) => t + (l.app ?? l.req) * uc(l.item_id), 0); return (
        <div key={r.id} className="card space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2"><b className="mr-auto">{dm(r.requested_at.slice(0, 10))} · by {r.requested_by ? P.names[r.requested_by] ?? "someone" : "?"}</b>
            <span className={`rounded-full px-2 py-0.5 text-xs ${STATE[st] ?? ""}`}>{st[0].toUpperCase() + st.slice(1)}</span>{money && <span className="tabular-nums text-slate-600">≈ {inr(val)}</span>}</div>
          <ul className="text-sm">{r.lines.map((l) => <li key={l.line_id} className="flex flex-wrap items-center gap-2"><span className="flex-1">{P.itemMap.get(l.item_id)?.label}</span>
            <span className="tabular-nums text-slate-600">asked {q1(l.req)}{l.app !== null && l.app !== l.req ? ` · approved ${q1(l.app)}` : ""}{r.status === "ordered" ? ` · received ${q1(l.got)}` : ""}</span>
            {admin && r.status === "requested" && <input className="inp !w-20" inputMode="decimal" placeholder={q1(l.req)} value={trim[l.line_id] ?? ""} onChange={(e) => setTrim({ ...trim, [l.line_id]: e.target.value })} aria-label="Approve how many" />}</li>)}</ul>
          {(r.note || r.decide_note || r.vendor_name) && <p className="text-xs text-slate-500">{[r.note, r.vendor_name && `ordered from ${r.vendor_name}${r.expected_on ? `, expected ${dm(r.expected_on)}` : ""}`, r.decide_note].filter(Boolean).join(" · ")}</p>}
          <div className="flex flex-wrap gap-2">
            {admin && r.status === "requested" && <><button type="button" className="btn btn-sm btn-primary" disabled={busy === r.id} onClick={() => decide(r, true)}>Approve</button><button type="button" className="btn btn-sm" disabled={busy === r.id} onClick={() => decide(r, false)}>Turn down</button></>}
            {admin && (r.status === "approved" || r.status === "ordered") && st !== "received" && <button type="button" className="btn btn-sm" disabled={busy === r.id} onClick={() => order(r)}>{r.status === "ordered" ? "Change vendor / date" : "Mark ordered"}</button>}
            {(admin || r.status === "requested") && ["requested", "approved", "ordered"].includes(r.status) && st !== "received" && <button type="button" className="text-xs underline text-red-700" disabled={busy === r.id} onClick={() => cancel(r)}>cancel</button>}
          </div>
        </div>); })}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
