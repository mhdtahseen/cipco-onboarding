"use client";
import { useMemo, useState } from "react";
import { againLines, mrrDiff, type InvBill, type InvItem, type Mrr, type MrrLine } from "@/lib/inventory";

// A bill on the JSL portal: every MRR it has had (2026-11-inventory-mrr-history.sql), how the bill now compares with what they carried, and, for an
// Admin, a new MRR with the lines they tick, or an earlier MRR sent again. A new MRR then goes the usual way (gate details → Authorize → Send).
// The robot cannot change or cancel an MRR already on the portal: lines that went beyond the bill are shown, to sort out on the portal by hand.
const fmtQty = (n: number) => String(Math.round(n * 1000) / 1000);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
const KIND = { first: "First MRR", new: "New MRR", again: "Sent again" } as const;
const gateText = (g: Record<string, string> | null) => !g ? "" : g.received_by === "vehicle" ? `Vehicle ${g.vehicle_no || "—"}${g.driver ? ` · ${g.driver}` : ""}` : `By hand · ${g.name || "—"}${g.id_type ? ` (${g.id_type}${g.id_last4 ? ` ••${g.id_last4}` : ""})` : ""}`;

export default function MrrPanel({ bill, items, mrrs, admin, busy, onRequest, onCancel }: { bill: InvBill; items: InvItem[]; mrrs: Mrr[]; admin: boolean; busy: boolean;
  onRequest: (lines: MrrLine[] | null, againOf: string | null) => void; onCancel: () => void }) {
  const sent = mrrs.filter((m) => m.status === "sent"); const pending = mrrs.find((m) => m.id === bill.jsl_mrr && m.status === "pending");
  const d = useMemo(() => mrrDiff(items, mrrs), [items, mrrs]);
  const toGo = d.rows.filter((r) => r.diff > 0), over = d.rows.filter((r) => r.diff < 0), changed = d.rows.filter((r) => r.changed);
  const canRaise = admin && bill.jsl_status === "submitted" && !bill.jsl_mrr && bill.status === "recorded" && !bill.voided_at;
  const [open, setOpen] = useState(false); const [pick, setPick] = useState<Record<string, { on: boolean; qty: string }>>({}); const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  // ticked to start with: what has not gone yet, and what was renamed or given another unit since it went (at the bill's quantity)
  const startPick = () => { setPick(Object.fromEntries(d.rows.map((r) => [r.item.id, { on: r.diff > 0 || r.changed, qty: fmtQty(r.diff > 0 ? r.diff : Number(r.item.qty)) }]))); setOpen(true); };
  const chosen = d.rows.filter((r) => pick[r.item.id]?.on).map((r) => ({ item_id: r.item.id, name: r.item.name, qty: Number(pick[r.item.id].qty), unit: r.item.unit }));
  const badQty = chosen.some((l) => !(l.qty > 0));
  const list = (ls: MrrLine[]) => ls.map((l) => `• ${l.name}: ${fmtQty(Number(l.qty))} ${l.unit}`).join("\n");

  return (
    <section className="card !p-3 space-y-3" data-mrrs>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">MRRs on the JSL portal</h2><span className="text-xs text-slate-500">{sent.length} sent</span></div>

      <ol className="space-y-2">{mrrs.filter((m) => m.status !== "pending").map((m) => { const isOpen = showAll[m.id] ?? false; return (
        <li key={m.id} className={`rounded-xl border p-2 text-sm ${m.status === "cancelled" ? "border-slate-200 text-slate-400" : "border-slate-200"}`}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><b>#{m.seq}</b><span className="tabular-nums">{m.requisition_no ?? "—"}</span><span className="text-xs text-slate-500">{KIND[m.kind]}{m.kind === "again" && m.again_of ? ` of #${mrrs.find((x) => x.id === m.again_of)?.seq ?? "?"}` : ""} · {m.status === "cancelled" ? "cancelled, not sent" : when(m.sent_at)}</span>
            <button className="text-xs text-blue-700 underline" onClick={() => setShowAll({ ...showAll, [m.id]: !isOpen })}>{isOpen ? "hide" : `${m.lines.length} line${m.lines.length === 1 ? "" : "s"}`}</button>
            {canRaise && m.status === "sent" && <button className="btn btn-sm ml-auto" disabled={busy} onClick={() => { const a = againLines(m, items); if (confirm(`Send MRR #${m.seq} (${m.requisition_no}) again as a new MRR?\n\n${list(a.lines)}${a.changes.length ? `\n\nAs on the bill now:\n${a.changes.map((c) => `• ${c}`).join("\n")}` : ""}\n\nThe gate details are the last ones used; you can change them before authorizing. It is sent the usual way.`)) onRequest(a.lines, m.id); }}>Send again</button>}</div>
          {isOpen && <ul className="mt-1 text-xs text-slate-600 space-y-0.5">{m.lines.map((l, n) => <li key={n}>{l.name}: <b className="tabular-nums">{fmtQty(Number(l.qty))}</b> {l.unit}</li>)}{m.gate && <li className="text-slate-400">{gateText(m.gate)}{m.gate.wo ? ` · WO ${m.gate.wo}` : ""}</li>}</ul>}
        </li>); })}</ol>

      {pending && <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-2 text-sm space-y-1" data-mrr-pending>
        <div className="flex flex-wrap items-center gap-2"><b>#{pending.seq} · {pending.kind === "again" ? `sending #${mrrs.find((x) => x.id === pending.again_of)?.seq ?? "?"} again` : "new MRR"}</b><span className="text-xs text-slate-600">being prepared: check the gate details (step 3), then authorize and send it (step 4)</span>
          {admin && ["none", "authorized", "failed"].includes(bill.jsl_status) && <button className="btn btn-sm ml-auto" disabled={busy} onClick={() => confirm(`Cancel MRR #${pending.seq}? Nothing has gone to the portal for it.`) && onCancel()}>Cancel it</button>}</div>
        <ul className="text-xs text-slate-700 space-y-0.5">{pending.lines.map((l, n) => <li key={n}>{l.name}: <b className="tabular-nums">{fmtQty(Number(l.qty))}</b> {l.unit}</li>)}</ul></div>}

      {!pending && (toGo.length > 0 || over.length > 0 || d.gone.length > 0 || changed.length > 0) && <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-2 text-sm space-y-1" data-mrr-diff>
        <div className="font-medium text-amber-900">The bill has changed since its MRRs</div>
        {changed.map((r) => <div key={"c" + r.item.id} className="text-xs">• {r.item.name}: {r.last!.unit !== r.item.unit ? <>unit <b>{r.last!.unit}</b> on MRR {r.last!.ref ?? `#${r.last!.seq}`}, <b>{r.item.unit}</b> on the bill now</> : <>named {r.last!.name} on MRR {r.last!.ref ?? `#${r.last!.seq}`}</>}. Raise a new MRR if the gate needs it right.</div>)}
        {toGo.map((r) => <div key={r.item.id} className="text-xs">• {r.item.name}: {fmtQty(Number(r.item.qty))} {r.item.unit} on the bill, {fmtQty(r.sent)} sent → <b>{fmtQty(r.diff)} not on any MRR</b></div>)}
        {over.map((r) => <div key={r.item.id} className="text-xs text-rose-800">• {r.item.name}: the MRRs carry {fmtQty(-r.diff)} {r.item.unit} more than the bill ({fmtQty(r.sent)} sent, {fmtQty(Number(r.item.qty))} on the bill). The robot cannot change an MRR: sort it out on the portal if needed.</div>)}
        {d.gone.map((g) => <div key={g.name + g.unit} className="text-xs text-rose-800">• {g.name}: {fmtQty(g.qty)} {g.unit} went on an MRR but is no longer on the bill. Sort it out on the portal if needed.</div>)}
      </div>}

      {canRaise && !open && <button className="btn btn-sm" disabled={busy} onClick={startPick}>New MRR…</button>}
      {canRaise && open && <div className="rounded-xl border border-slate-200 p-2 space-y-2" data-mrr-pick>
        <div className="text-sm font-medium">Tick the lines for the new MRR</div>
        {d.rows.map((r) => { const p = pick[r.item.id] ?? { on: false, qty: "" }; return (
          <label key={r.item.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.on} onChange={(e) => setPick({ ...pick, [r.item.id]: { ...p, on: e.target.checked } })} />
            <span className="min-w-0 flex-1 break-words">{r.item.name}<span className="block text-xs text-slate-400">{fmtQty(Number(r.item.qty))} on the bill, {fmtQty(r.sent)} sent</span></span>
            <input className="inp !w-24 !py-0.5 text-right tabular-nums" inputMode="decimal" aria-label={`${r.item.name}: quantity for the new MRR`} disabled={!p.on} value={p.qty} onChange={(e) => setPick({ ...pick, [r.item.id]: { ...p, qty: e.target.value.replace(/[^\d.]/g, "") } })} /><span className="text-xs text-slate-500 w-10">{r.item.unit}</span></label>); })}
        <p className="text-[11px] text-slate-500">Ticked to start with: what is on the bill and not on any MRR yet. Any line and quantity can be chosen.</p>
        <div className="flex flex-wrap gap-2"><button className="btn btn-primary btn-sm" disabled={busy || !chosen.length || badQty} onClick={() => confirm(`Raise a new MRR with ${chosen.length} line${chosen.length === 1 ? "" : "s"}?\n\n${list(chosen)}\n\nYou then check the gate details (the last ones used), authorize and send it as usual.`) && (onRequest(chosen, null), setOpen(false))}>Raise new MRR ({chosen.length})</button><button className="btn btn-sm" onClick={() => setOpen(false)}>Cancel</button></div>
      </div>}
      {!admin && sent.length > 0 && !pending && <p className="text-[11px] text-slate-400">An Admin can raise a new MRR or send one again.</p>}
    </section>
  );
}
