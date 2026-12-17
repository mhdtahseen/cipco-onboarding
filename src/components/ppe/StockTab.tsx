"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { istToday } from "@/lib/attendance";
import { forecast } from "@/lib/ppe";
import { dm, inr, q1, type Ppe } from "./usePpe";

// PPE stock at the site (the Inventory register's ledger): in stock, weeks left at the current rate, and how it moved: received (bills, opening),
// given out, returned, missing at a recount, lost or used in the store, transferred. Admin / Operations add bill lines to PPE stock (with their cost),
// enter what was already on site (opening), and recount: a recount that finds fewer is the leak nobody signed for.
type BillLine = { id: string; bill_id: string; name: string; qty: number; unit: string; rate: number; gst_pct: number; bill_no: string; bill_date: string; vendor_name: string };
const GUESS: [RegExp, string][] = [[/helmet/i, "helmet"], [/shoe/i, "shoes"], [/harness/i, "harness"], [/jacket|reflect/i, "jacket"], [/glove/i, "gloves"], [/goggle/i, "goggles"], [/mask|shield/i, "mask"], [/ear/i, "earplugs"], [/apron/i, "apron"]];

export default function StockTab({ P, projectId }: { P: Ppe; projectId: string }) {
  const { staff, money } = useRole(); const today = istToday();   // money: cost columns are hidden from site roles
  const [lines, setLines] = useState<BillLine[]>([]); const [pick, setPick] = useState<Record<string, { item: string; qty: string }>>({});
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  useEffect(() => { if (!staff) return; let on = true; (async () => {
    const sb = supabase();
    const { data: bills } = await sb.from("inventory_bills").select("id, bill_no, bill_date, vendor_name").eq("project_id", projectId).eq("status", "recorded").is("voided_at", null).neq("kind", "gas").order("bill_date", { ascending: false }).limit(80);
    const bl = (bills || []) as { id: string; bill_no: string; bill_date: string; vendor_name: string }[]; if (!bl.length) { if (on) setLines([]); return; }
    const { data: its } = await sb.from("inventory_bill_items").select("id, bill_id, name, qty, unit, rate, gst_pct").in("bill_id", bl.map((b) => b.id));
    const ids = ((its || []) as { id: string }[]).map((x) => x.id); const { data: used } = ids.length ? await sb.from("tool_moves").select("bill_item_id").in("bill_item_id", ids).is("voided_at", null) : { data: [] };
    const taken = new Set(((used || []) as { bill_item_id: string }[]).map((x) => x.bill_item_id));
    const out = ((its || []) as any[]).filter((x) => !taken.has(x.id) && GUESS.some(([re]) => re.test(x.name))).map((x) => { const b = bl.find((y) => y.id === x.bill_id)!; return { ...x, qty: Number(x.qty), rate: Number(x.rate), gst_pct: Number(x.gst_pct), bill_no: b.bill_no, bill_date: b.bill_date, vendor_name: b.vendor_name }; });
    if (on) setLines(out.sort((a, b) => b.bill_date.localeCompare(a.bill_date)));
  })(); return () => { on = false; }; }, [projectId, staff, P.stock]);
  const guess = (name: string) => { const g = GUESS.find(([re]) => re.test(name))?.[1]; return P.items.find((i) => g && i.label.toLowerCase().includes(g === "shoes" ? "shoe" : g === "gloves" ? "glove" : g === "earplugs" ? "earplug" : g))?.item_id ?? ""; };

  async function receive(l: BillLine) {
    const p = pick[l.id] ?? { item: guess(l.name), qty: String(l.qty) }; if (!p.item) { setErr("Choose which PPE item this line is."); return; }
    setBusy(l.id); setErr("");
    const { error } = await supabase().rpc("tool_receive_from_bill", { p_bill: l.bill_id, p_lines: [{ bill_item_id: l.id, qty: Number(p.qty), tool_item_id: p.item, alias: l.name }] }); setBusy("");
    if (error) setErr(error.message); else { setOk(`${l.name}: added to PPE stock ✓`); P.load(); }
  }
  async function move(itemId: string, kind: "count" | "opening") {
    const label = P.itemMap.get(itemId)?.label; const cur = P.stock.find((s) => s.item_id === itemId)?.ok ?? 0;
    const a = prompt(kind === "count" ? `Recount ${label}: how many are in the store now? (recorded: ${cur})` : `${label} already on site before the app (opening stock): how many?`); if (a === null) return;
    const n = Number(a); if (!(n >= 0)) return; const note = kind === "count" ? prompt("Why the recount (e.g. monthly count)?", "Monthly count") : "Opening stock";
    if (kind === "count" && !note?.trim()) return;
    setBusy(itemId); const { error } = await supabase().rpc("tool_move", { p_item: itemId, p_project: projectId, p_kind: kind, p_qty: n, p_condition: "ok", p_date: today, p_note: note });
    setBusy(""); if (error) setErr(error.message); else { setOk(kind === "count" ? (n < cur ? `${label}: ${cur - n} missing at the recount ✓` : "Recount saved ✓") : "Opening stock saved ✓"); P.load(); }
  }

  return (
    <div className="space-y-4" data-ppe-stock>
      {/* on a phone: one card per item; from a tablet up: the table */}
      <ul className="sm:hidden space-y-2" data-ppe-stock-cards>{P.items.filter((i) => i.active).map((it) => { const s = P.stock.find((x) => x.item_id === it.item_id); const f = forecast(P.issues, it.item_id, s?.ok ?? 0, today); const low = f.weeksLeft !== null && P.policy && f.weeksLeft < P.policy.low_weeks; const miss = Math.max(0, -(s?.counted ?? 0)) + (s?.lost ?? 0); return (
        <li key={it.item_id} className="card !py-3 space-y-1.5 text-sm">
          <div className="flex items-baseline gap-2"><b className="flex-1 min-w-0">{it.label}</b><span className={`text-lg font-semibold tabular-nums ${low ? "text-rose-700" : ""}`}>{q1(s?.ok ?? 0)}</span><span className="text-xs text-slate-500">in stock</span></div>
          <div className={`text-xs ${low ? "text-rose-700 font-semibold" : "text-slate-600"}`}>{f.weeksLeft === null ? "Not given out in the last 4 weeks" : `${f.weeksLeft} weeks left · ${f.perWeek} a week`}{(s?.damaged ?? 0) > 0 ? ` · ${q1(s!.damaged)} damaged` : ""}</div>
          <div className="grid grid-cols-4 gap-1 text-center text-xs"><div><div className="text-slate-500">Received</div><b>{q1(s?.received ?? 0)}</b></div><div><div className="text-slate-500">Given</div><b>{q1(s?.issued ?? 0)}</b></div><div><div className="text-slate-500">Returned</div><b>{q1(s?.returned ?? 0)}</b></div><div><div className="text-slate-500">Missing</div><b className={miss > 0 ? "text-rose-700" : ""}>{q1(miss)}</b></div></div>
          {money && <div className="text-xs text-slate-600">{inr(s?.unit_cost ?? it.default_cost)} each · stock value {inr((s?.ok ?? 0) * (s?.unit_cost ?? 0))}</div>}
          {staff && <div className="flex gap-2 pt-1"><button type="button" className="btn btn-sm" disabled={busy === it.item_id} onClick={() => move(it.item_id, "count")}>Recount</button>{!(s?.received) && <button type="button" className="btn btn-sm" disabled={busy === it.item_id} onClick={() => move(it.item_id, "opening")}>Opening stock</button>}</div>}
        </li>); })}
        <li className="text-xs text-slate-500 px-1">Weeks left: at the rate given out over the last 4 weeks. Missing: found short at a recount, or lost in the store.</li></ul>
      <div className="card !p-0 overflow-x-auto hidden sm:block">
        <table className="w-full text-sm min-w-[44rem]"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr>
          <th className="text-left p-2.5">Item</th><th className="text-right">In stock</th><th className="text-right">Weeks left</th><th className="text-right">Received</th><th className="text-right">Given</th><th className="text-right">Returned</th><th className="text-right">Missing / lost</th>{money && <><th className="text-right">Cost / unit</th><th className="text-right pr-3">Stock value</th></>}{staff && <th />}</tr></thead>
          <tbody className="divide-y divide-slate-100">{P.items.filter((i) => i.active).map((it) => { const s = P.stock.find((x) => x.item_id === it.item_id); const f = forecast(P.issues, it.item_id, s?.ok ?? 0, today); const low = f.weeksLeft !== null && P.policy && f.weeksLeft < P.policy.low_weeks; const miss = Math.max(0, -(s?.counted ?? 0)) + (s?.lost ?? 0); return (
            <tr key={it.item_id}><td className="p-2.5 font-medium">{it.label}</td>
              <td className={`text-right tabular-nums ${low ? "text-rose-700 font-semibold" : ""}`}>{q1(s?.ok ?? 0)}{(s?.damaged ?? 0) > 0 ? ` (+${q1(s!.damaged)} damaged)` : ""}</td>
              <td className={`text-right tabular-nums ${low ? "text-rose-700 font-semibold" : "text-slate-600"}`}>{f.weeksLeft === null ? "–" : f.weeksLeft}{f.perWeek ? <span className="block text-[10px] text-slate-400">{f.perWeek}/week</span> : null}</td>
              <td className="text-right tabular-nums">{q1(s?.received ?? 0)}</td><td className="text-right tabular-nums">{q1(s?.issued ?? 0)}</td><td className="text-right tabular-nums">{q1(s?.returned ?? 0)}</td>
              <td className={`text-right tabular-nums ${miss > 0 ? "text-rose-700 font-semibold" : ""}`}>{q1(miss)}</td>
              {money && <><td className="text-right tabular-nums">{inr(s?.unit_cost ?? it.default_cost)}</td><td className="text-right tabular-nums pr-3">{inr((s?.ok ?? 0) * (s?.unit_cost ?? 0))}</td></>}
              {staff && <td className="pr-2 text-right whitespace-nowrap"><button type="button" className="text-xs underline text-blue-700" disabled={busy === it.item_id} onClick={() => move(it.item_id, "count")}>recount</button>{!(s?.received) && <button type="button" className="ml-2 text-xs underline text-slate-500" disabled={busy === it.item_id} onClick={() => move(it.item_id, "opening")}>opening</button>}</td>}
            </tr>); })}</tbody></table>
        <p className="px-3 py-2 text-xs text-slate-500">Weeks left: at the rate given out over the last 4 weeks. Missing / lost: found short at a recount, or lost in the store. Recount the store regularly: anything short that nobody signed for shows here.</p>
      </div>
      {staff && <div className="card space-y-2">
        <h3 className="font-semibold">Add PPE from purchase bills</h3>
        <p className="text-xs text-slate-500">PPE lines on recorded bills for this project, not added yet. The cost per unit is the bill's rate plus GST.</p>
        {!lines.length ? <p className="text-sm text-slate-500">Nothing waiting.</p> : <ul className="divide-y divide-slate-100 text-sm">{lines.map((l) => { const p = pick[l.id] ?? { item: guess(l.name), qty: String(l.qty) }; return (
          <li key={l.id} className="py-2 flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[12rem]"><b>{l.name}</b> <span className="text-xs text-slate-500">{l.qty} {l.unit} × ₹{l.rate} + {l.gst_pct}% · bill {l.bill_no || "—"} {dm(l.bill_date)} · {l.vendor_name}</span></span>
            <select className="inp !w-auto" value={p.item} onChange={(e) => setPick({ ...pick, [l.id]: { ...p, item: e.target.value } })}><option value="">Which item?</option>{P.items.map((i) => <option key={i.item_id} value={i.item_id}>{i.label}</option>)}</select>
            <input className="inp !w-20" inputMode="decimal" value={p.qty} onChange={(e) => setPick({ ...pick, [l.id]: { ...p, qty: e.target.value } })} />
            <button type="button" className="btn btn-sm btn-primary" disabled={busy === l.id} onClick={() => receive(l)}>Add to stock</button></li>); })}</ul>}
      </div>}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
