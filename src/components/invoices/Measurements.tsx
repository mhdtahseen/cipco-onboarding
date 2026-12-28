"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { money, qtyText, type WoItem } from "@/lib/invoice";
import { calcRow, KINDS, kindsFor, isWeightUnit, measuredTotal, pendingRows, sectionsOf, toMeasurement, type Measurement, type MKind } from "@/lib/abstract";

// The abstract of a bill, built on its invoice (2026-12-abstract.sql; docs/ABSTRACT.md): for each work-order line, the measurement rows that prove the
// quantity billed, with the weight or quantity worked out from the sizes. Every change here sets the bill's quantities (the invoice saves itself).
// Rows that cannot count yet (equipment without a weight, rows kept back) are listed under the line and carry to the next bill: each bill continues
// the abstract of the one before. Rows on an issued bill are locked; cancelling that bill releases them to the corrected one.
type Form = { id?: string; item: string; kind: MKind; label: string; ref: string; l: string; b: string; t: string; nos: string; wt: string; dia: string; len: string; pct: string; part: boolean; section: string };
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")));
const f2 = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(Number(v)));

/** "36 × 895 × 1265 × 6 mm", "72 × 450 mm at 0.888 kg/m", "8 inch × 650 m" */
function sizeText(m: Measurement): string {
  const n = qtyText(m.nos);
  if (m.kind === "plate") return `${n} × ${f2(m.l_mm)} × ${f2(m.b_mm)} × ${f2(m.t_mm)} mm`;
  if (m.kind === "length") return `${n} × ${f2(m.l_mm)} mm at ${f2(m.unit_wt)} kg/m`;
  if (m.kind === "weight") return Number(m.unit_wt) > 0 ? `${n} × ${qtyText(Number(m.unit_wt))} kg` : "weight needed";
  if (m.kind === "pipe") return `${Number(m.nos) === 1 ? "" : `${n} × `}${f2(m.dia_in)} inch × ${qtyText(Number(m.length_m))} m`;
  if (m.kind === "count") return n;
  return "";
}

export default function Measurements({ woId, invoiceId, billNo, editable, onChanged }: { woId: string; invoiceId: string; billNo: number; editable: boolean; onChanged: () => void | Promise<void> }) {
  const [items, setItems] = useState<WoItem[]>([]); const [rows, setRows] = useState<Measurement[] | null>(null); const [earlier, setEarlier] = useState<Record<string, number>>({});
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [form, setForm] = useState<Form | null>(null); const [extra, setExtra] = useState<Set<string>>(new Set());
  const sb = useMemo(() => supabase(), []);
  // the abstract can be long: the whole section folds away, and each line folds to its summary (only a remembered convenience, never needed for the page to work)
  const [hasSection, setHasSection] = useState(false);
  const [open, setOpen] = useState(true); const [lines, setLines] = useState<Set<string>>(new Set());
  useEffect(() => { try { if (localStorage.getItem("abstract-open") === "0") setOpen(false); } catch {} }, []);
  const pickOpen = (v: boolean) => { setOpen(v); try { localStorage.setItem("abstract-open", v ? "1" : "0"); } catch {} };
  const flip = (id: string) => setLines((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const load = useCallback(async () => {
    const [it, ms, bs] = await Promise.all([sb.from("work_order_items").select("*").eq("work_order_id", woId).order("sort"), sb.from("wo_measurements").select("*").eq("work_order_id", woId).order("sort").order("created_at"),
      sb.from("invoices").select("id").eq("work_order_id", woId).eq("status", "issued").neq("id", invoiceId)]);
    if (ms.error) { setRows([]); return; }
    { const pr = await sb.from("wo_measurements").select("section").limit(1); setHasSection(!pr.error); }   // sub-sections need 2026-12-abstract-sections.sql
    const issued = ((bs.data || []) as { id: string }[]).map((b) => b.id); const done: Record<string, number> = {};
    if (issued.length) { const { data } = await sb.from("invoice_items").select("work_order_item_id,qty").in("invoice_id", issued); ((data || []) as { work_order_item_id: string | null; qty: number }[]).forEach((l) => { if (l.work_order_item_id) done[l.work_order_item_id] = (done[l.work_order_item_id] || 0) + Number(l.qty); }); }
    setItems(((it.data || []) as Record<string, unknown>[]).map((x) => ({ ...x, qty: Number(x.qty), rate: Number(x.rate) })) as WoItem[]); setEarlier(done);
    // this bill's rows, and (while it is a draft) the rows not on any bill yet
    setRows(((ms.data || []) as Record<string, unknown>[]).map(toMeasurement).filter((m) => m.invoice_id === invoiceId || (editable && !m.invoice_id)));
  }, [sb, woId, invoiceId, editable]);
  useEffect(() => { load(); }, [load]);

  const blank = (item: WoItem, keep?: Form): Form => ({ item: item.id, kind: keep?.kind ?? kindsFor(item.unit)[0], label: "", ref: keep?.ref ?? "", l: "", b: "", t: keep?.kind === "plate" ? keep.t : "", nos: "1", wt: keep?.kind === "length" ? keep.wt : "", dia: keep?.kind === "pipe" ? keep.dia : "", len: "", pct: "100", part: false, section: keep?.section ?? "" });
  const edit = (m: Measurement): Form => ({ id: m.id, item: m.work_order_item_id, kind: m.kind, label: m.label, ref: m.ref ?? "", l: f2(m.l_mm), b: f2(m.b_mm), t: f2(m.t_mm), nos: f2(m.nos), wt: f2(m.unit_wt), dia: f2(m.dia_in), len: f2(m.length_m), pct: f2(m.pct), part: m.is_part, section: m.section ?? "" });
  const asRow = (f: Form) => ({ kind: f.kind, l_mm: num(f.l), b_mm: num(f.b), t_mm: num(f.t), nos: num(f.nos) ?? 1, unit_wt: num(f.wt), dia_in: num(f.dia), length_m: num(f.len), pct: num(f.pct) ?? 100, is_part: f.part });
  /** after any change: the invoice takes the rows that count and saves its quantities; then this list is read again */
  const changed = async () => { await onChanged(); await load(); };

  async function save(again: boolean) {
    if (!form) return; const item = items.find((i) => i.id === form.item); if (!item) return;
    if (!form.label.trim()) { setErr(form.kind === "note" ? "Write the note." : "Say what was measured."); return; }
    const vals = asRow(form); if (Object.values(vals).some((v) => typeof v === "number" && Number.isNaN(v))) { setErr("Enter numbers only in the size boxes."); return; }
    if (!(vals.pct > 0 && vals.pct <= 100)) { setErr("The share claimed is from 1 to 100%."); return; }
    const c = calcRow(vals, item.unit); if (c.problem) { setErr(c.problem); return; }
    setBusy(true); setErr("");
    const body = { ...vals, label: form.label.trim(), ref: form.ref.trim() || null, ...(form.kind === "note" ? { nos: 1, pct: 100, is_part: false } : {}), ...(hasSection ? { section: form.kind === "note" ? null : form.section.trim() || null } : {}) };
    const mine = (rows || []).filter((m) => m.work_order_item_id === item.id);
    // a new row goes on this bill at once when its line is already on it (a note or a part has no quantity of its own to be taken by)
    const onBill = mine.some((m) => m.invoice_id === invoiceId) && (form.kind === "note" || form.part);
    const { error } = form.id ? await sb.from("wo_measurements").update(body).eq("id", form.id) : await sb.from("wo_measurements").insert({ ...body, work_order_id: woId, work_order_item_id: item.id, sort: Math.max(0, ...mine.map((m) => m.sort)) + 1, ...(onBill ? { invoice_id: invoiceId } : {}) });
    if (error) { setBusy(false); setErr(error.message); return; }
    setForm(again && !form.id ? blank(item, form) : null); await changed(); setBusy(false);
  }
  async function remove(m: Measurement) { if (!confirm(`Remove "${m.label}"?`)) return; setErr(""); const { error } = await sb.from("wo_measurements").delete().eq("id", m.id); if (error) setErr(error.message); else await changed(); }
  async function patch(m: Measurement, p: Partial<Measurement>) { setErr(""); const { error } = await sb.from("wo_measurements").update(p).eq("id", m.id); if (error) setErr(error.message); else await changed(); }

  if (rows === null) return null;
  const shown = items.filter((i) => rows.some((m) => m.work_order_item_id === i.id) || extra.has(i.id) || form?.item === i.id); const others = items.filter((i) => !shown.includes(i));
  if (!editable && !rows.length) return null;

  return (
    <section className="card mob space-y-3" data-measurements>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold mr-auto min-w-0"><button type="button" className="flex items-center gap-2 text-left" aria-expanded={open} onClick={() => pickOpen(!open)}>
          <span aria-hidden className="text-slate-500 w-4">{open ? "▾" : "▸"}</span>
          <span>Abstract <span className="font-normal text-sm text-slate-500">· the measurements behind Bill {billNo}</span></span></button></h2>
        {open && shown.length > 0 && <button type="button" className="btn btn-sm" onClick={() => setLines(lines.size >= shown.length ? new Set() : new Set(shown.map((i) => i.id)))}>{lines.size >= shown.length ? "Fold all lines" : "Open all lines"}</button>}
        {rows.some((m) => m.invoice_id === invoiceId) && <a className="btn btn-sm" href={`/api/invoices/${invoiceId}/abstract`} target="_blank">{editable ? "Preview the abstract" : "Abstract PDF"}</a>}
      </div>
      {!open && <p className="text-xs text-slate-500 pl-6">{shown.length} {shown.length === 1 ? "line" : "lines"} · {rows.filter((m) => m.kind !== "note").length} measurement rows · {rows.filter((m) => m.invoice_id === invoiceId).length} on this bill{rows.some((m) => m.kind === "weight" && !m.invoice_id && !(Number(m.unit_wt) > 0)) ? <span className="text-amber-800"> · some equipment has no weight yet</span> : null}. Press the heading to open it.</p>}
      {err && !open && <p className="warn" role="alert">{err}</p>}
      {open && <>
      {editable && <p className="text-xs text-slate-500">For each line you bill, enter what was done: sizes, packing-list weights, pipe lengths. The weight or quantity is worked out, the bill&apos;s quantity follows it, and the draft saves itself. Equipment listed without a weight, and rows you keep back, stay under the line and carry to the next bill.</p>}
      {err && <p className="warn" role="alert">{err}</p>}

      <div className="divide-y divide-slate-100">{shown.map((item) => {
        const mine = rows.filter((m) => m.work_order_item_id === item.id); const here = mine.filter((m) => m.invoice_id === invoiceId), wait = mine.filter((m) => !m.invoice_id);
        const pend = pendingRows(wait).length; const byWt = isWeightUnit(item.unit); const measured = measuredTotal(here), before = earlier[item.id] || 0;
        const unfolded = lines.has(item.id) || form?.item === item.id;
        const groups = [{ key: "here", title: `On this bill · ${qtyText(measured)} ${item.unit}`, list: here }, { key: "wait", title: "Listed, not on this bill yet · carries to the next bill", list: wait }].filter((g) => g.list.length);
        return (
          <div key={item.id} className="py-2.5 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <button type="button" className="min-w-0 sm:mr-auto flex items-start gap-2 text-left" aria-expanded={unfolded} onClick={() => flip(item.id)} title={unfolded ? "Fold this line" : "Show this line's rows"}>
                <span aria-hidden className="text-slate-500 w-4 mt-0.5">{unfolded ? "▾" : "▸"}</span><span className="min-w-0"><span className="block text-sm font-medium">{item.description}</span>
                <span className="block text-xs text-slate-500">PO {qtyText(item.qty)} {item.unit} · earlier bills {qtyText(before)} · <span className="text-emerald-800 font-medium">this bill {qtyText(measured)}</span> · to date {qtyText(before + measured)} · balance {qtyText(item.qty - before - measured)}
                  {pend > 0 && <span className="text-amber-800"> · {pend} without a weight</span>}{!unfolded && mine.length > 0 ? <span> · {mine.length} {mine.length === 1 ? "row" : "rows"}</span> : null}</span></span></button>
              {editable && form?.item !== item.id && <button type="button" className="btn btn-sm shrink-0" onClick={() => { setErr(""); setLines((x) => new Set(x).add(item.id)); setForm(blank(item)); }}>+ Add measurement</button>}
            </div>
            {unfolded && groups.map((g) => (
              <div key={g.key} className="space-y-1">
                <div className={`text-[11px] uppercase tracking-wide ${g.key === "wait" ? "text-amber-800" : "text-slate-500"}`}>{g.title}</div>
                <div className="overflow-x-auto"><table className="w-full text-sm min-w-[34rem]"><tbody>{[...sectionsOf(g.list.filter((m) => m.kind !== "note")), { name: null, rows: g.list.filter((m) => m.kind === "note"), kg: 0, qty: 0 }].filter((x) => x.rows.length).flatMap((sec) => [   // notes belong to no sub-section: listed last
                  ...(sec.name !== null ? [<tr key={`sec-${sec.name}`} className="bg-slate-50"><td colSpan={editable ? 3 : 2} className="p-1.5 text-xs font-semibold text-[#1e4fa3]">{sec.name}<span className="font-normal text-slate-500"> · {qtyText(sec.qty)} {item.unit}</span></td></tr>] : []),
                  ...sec.rows.map((m) => form?.id === m.id ? null : (
                  <tr key={m.id} className="border-t border-slate-100 align-top">
                    <td className="p-1.5">{m.kind === "note" ? <span className="text-slate-600">Note: {m.label}</span> : <><span className={m.is_part ? "text-slate-500" : ""}>{m.is_part ? "· " : ""}{m.label}</span>
                      {m.ref && <span className="text-xs text-slate-500"> · {m.ref}</span>}{m.hold && <span className="ml-1.5 text-[11px] rounded-full px-2 py-0.5 bg-slate-100 text-slate-600">kept for a later bill</span>}
                      <div className={`text-xs ${m.kind === "weight" && !(Number(m.unit_wt) > 0) ? "text-amber-800" : "text-slate-500"}`}>{sizeText(m)}{Number(m.pct) < 100 ? ` · ${f2(m.pct)}% claimed` : ""}</div></>}</td>
                    <td className="p-1.5 text-right tabular-nums whitespace-nowrap">{m.kind === "note" ? "" : m.is_part ? <span className="text-xs text-slate-500">in the row above</span> : byWt ? <>{money(Number(m.weight_kg || 0))} kg</> : <>{qtyText(Number(m.qty))} {item.unit}</>}</td>
                    {editable && <td className="p-1.5 text-right whitespace-nowrap"><span className="inline-flex gap-1.5">
                      <button type="button" className="btn btn-sm" onClick={() => { setErr(""); setForm(edit(m)); }}>Edit</button>
                      {g.key === "here" && <button type="button" className="btn btn-sm" title="Leave it for a later bill" onClick={() => patch(m, { invoice_id: null, hold: true })}>Keep for later</button>}
                      {g.key === "wait" && m.hold && <button type="button" className="btn btn-sm" title="Put it on this bill" onClick={() => patch(m, { hold: false })}>Bill it now</button>}
                      <button type="button" className="btn btn-sm text-rose-700" onClick={() => remove(m)}>Remove</button></span></td>}
                  </tr>))])}</tbody></table></div>
              </div>))}
            {unfolded && !mine.length && form?.item !== item.id && <p className="text-sm text-slate-500">No measurements on this line yet.</p>}
            {form?.item === item.id && <RowForm form={form} setForm={setForm} unit={item.unit} sections={hasSection ? [...new Set(mine.map((m) => (m.section || "").trim()).filter(Boolean))] : null} busy={busy} onSave={() => save(false)} onSaveAnother={() => save(true)} onCancel={() => setForm(null)} />}
          </div>); })}</div>
      {!shown.length && <p className="text-sm text-slate-500">No measurements yet. Choose a line of the order to start this bill&apos;s abstract.</p>}
      {editable && others.length > 0 && <label className="block max-w-xl"><span className="lbl">Add measurements to another line of the order</span>
        <select className="inp" value="" onChange={(e) => { const id = e.target.value; if (!id) return; setExtra((x) => new Set(x).add(id)); setLines((x) => new Set(x).add(id)); const it = items.find((i) => i.id === id); if (it) { setErr(""); setForm(blank(it)); } }}>
          <option value="">Choose a line…</option>{others.map((i) => <option key={i.id} value={i.id}>{i.description} ({i.unit})</option>)}</select></label>}
      </>}
    </section>
  );
}

function RowForm({ form, setForm, unit, sections, busy, onSave, onSaveAnother, onCancel }: { form: Form; setForm: (f: Form) => void; unit: string; sections: string[] | null; busy: boolean; onSave: () => void; onSaveAnother: () => void; onCancel: () => void }) {
  const set = (p: Partial<Form>) => setForm({ ...form, ...p }); const kinds = kindsFor(unit); const k = form.kind;
  const c = calcRow({ kind: k, l_mm: num(form.l), b_mm: num(form.b), t_mm: num(form.t), nos: num(form.nos) ?? 1, unit_wt: num(form.wt), dia_in: num(form.dia), length_m: num(form.len), pct: num(form.pct) ?? 100, is_part: form.part }, unit);
  const box = (label: string, key: "l" | "b" | "t" | "nos" | "wt" | "dia" | "len" | "pct", ph = "") => <label className="block"><span className="lbl">{label}</span><input className="inp text-right" inputMode="decimal" value={form[key]} placeholder={ph} onChange={(e) => set({ [key]: e.target.value } as Partial<Form>)} /></label>;
  return (
    <div className="rounded-lg border border-[#1e4fa3]/30 bg-slate-50/60 p-3 space-y-2" data-measure-form>
      {!form.id && <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of measurement">{kinds.map((x) => <button key={x} type="button" role="radio" aria-checked={k === x} className={`chip ${k === x ? "chip-on" : ""}`} onClick={() => set({ kind: x })}>{KINDS.find((y) => y.key === x)!.label}</button>)}</div>}
      <p className="text-[11px] text-slate-500">{KINDS.find((y) => y.key === k)!.hint}</p>
      {k === "note" ? <label className="block"><span className="lbl">Note printed under this line&apos;s sheet</span><textarea className="inp" rows={2} value={form.label} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Work started 20 Nov, completed 19 Dec. Hold-up: 40 × 40 × 5 angle not available at site." /></label> : <>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block"><span className="lbl">{k === "weight" ? "Equipment / material" : k === "pipe" ? "Line" : "Item"}</span><input className="inp" value={form.label} onChange={(e) => set({ label: e.target.value })} placeholder={k === "plate" ? "e.g. Chequer plate" : k === "length" ? "e.g. Bar 12 dia, Angle 40 × 40" : k === "weight" ? "e.g. Uncoiler with snubber roll" : k === "pipe" ? "e.g. Fire hydrant line" : "e.g. Valve 6 inch"} /></label>
          <label className="block"><span className="lbl">Reference <span className="font-normal text-slate-400">(drawing, packing list, protocol)</span></span><input className="inp" value={form.ref} onChange={(e) => set({ ref: e.target.value })} /></label></div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {k === "plate" && <>{box("Length mm", "l")}{box("Breadth mm", "b")}{box("Thickness mm", "t")}</>}
          {k === "length" && <>{box("Length mm", "l")}{box("kg per metre", "wt", "e.g. 0.888")}</>}
          {k === "weight" && box("Weight kg (each)", "wt", "empty = weigh later")}
          {k === "pipe" && <>{box("Diameter inch", "dia")}{box("Length m", "len")}</>}
          {box(k === "count" ? `Quantity (${unit})` : "Nos", "nos")}{box("Share claimed %", "pct")}</div>
        {sections && <label className="block max-w-md"><span className="lbl">Sub-section <span className="font-normal text-slate-400">(optional: groups rows on the sheet, each with its own sub-total)</span></span>
          <input className="inp" list={`secs-${form.item}`} value={form.section} onChange={(e) => set({ section: e.target.value })} placeholder="e.g. Equipment, as per the packing list" />
          <datalist id={`secs-${form.item}`}>{sections.map((x) => <option key={x} value={x} />)}</datalist></label>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.part} onChange={(e) => set({ part: e.target.checked })} />A part of the row above (listed, not counted again)</label>
        <p className="text-sm">{c.problem ? <span className="text-slate-500">{c.problem}</span> : form.part ? <span className="text-slate-500">Listed only: counted in the row above.</span>
          : <>Works out to <b className="tabular-nums">{c.kg !== null ? `${money(c.kg)} kg = ` : ""}{qtyText(c.qty)} {unit}</b>{k === "weight" && !(Number(num(form.wt)) > 0) ? <span className="text-amber-800"> (no weight yet: it counts nothing until entered)</span> : ""}</>}</p></>}
      <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onSave}>{busy ? "Saving…" : form.id ? "Save" : "Add"}</button>
        {!form.id && <button type="button" className="btn btn-sm" disabled={busy} onClick={onSaveAnother}>Add and add another</button>}<button type="button" className="btn btn-sm" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
