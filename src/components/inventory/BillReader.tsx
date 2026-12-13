"use client";
import UnitSelect from "@/components/UnitSelect";
import { prepareUpload } from "@/lib/compress";
import { inr, lineAmount, UNITS } from "@/lib/inventory";
import type { ReadBill, ReadItem, ReadUsage } from "@/lib/billRead";

export type AiLine = ReadItem & { on: boolean };

/** Sends the new photo (or, without one, the bill's saved photo) to /api/ai/read-bill */
export async function readBill(o: { projectId: string; photo: File | null; billId: string | null }): Promise<{ bill: ReadBill; usage: ReadUsage } | { error: string }> {
  const fd = new FormData(); fd.set("projectId", o.projectId);
  if (o.photo) fd.set("file", await prepareUpload(o.photo)); else if (o.billId) fd.set("bill", o.billId); else return { error: "Attach the photo of the bill first." };
  try {
    const r = await fetch("/api/ai/read-bill", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    return r.ok ? j : { error: j.error || `Could not read the bill (${r.status}).` };
  } catch { return { error: "No connection. Enter the bill by hand." }; }
}

export const usageText = (u: ReadUsage) => `${(u.ms / 1000).toFixed(1)} s · ${u.total.toLocaleString("en-IN")} tokens · free (≈ $${u.usd.toFixed(4)} on a paid plan)`;

/** The items Gemini read, to tick and check before they are added. A unit the JSL list doesn't have is chosen here. */
export function AiItems({ lines, setLines, existing, busy, onAdd, onDrop, onEdit }: { lines: AiLine[]; setLines: (l: AiLine[]) => void; existing: number; busy: boolean; onAdd?: () => void; onDrop: () => void; onEdit?: (l: AiLine) => void }) {
  const on = lines.filter((l) => l.on); const set = (n: number, p: Partial<AiLine>) => setLines(lines.map((l, i) => (i === n ? { ...l, ...p } : l)));
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">Items read from the bill ({lines.length})</h3><button type="button" className="btn btn-sm ml-auto" onClick={onDrop}>Don't use these</button></div>
      <p className="text-xs text-slate-600">{existing > 0 ? `This bill already has ${existing} item${existing === 1 ? "" : "s"}: tick only the ones missing. ` : ""}Check each line against the bill: names are copied as written, so correct spellings{onEdit ? " with Edit" : " after saving"}.{onAdd ? "" : " The ticked items are added when you save."}</p>
      <ol className="divide-y divide-violet-100">{lines.map((l, n) => (
        <li key={n} className="py-2 flex flex-wrap sm:flex-nowrap items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" aria-label={`Use ${l.name}`} checked={l.on} onChange={(e) => set(n, { on: e.target.checked })} />
          <div className="min-w-0 flex-1"><div className="font-medium break-words">{l.name}</div>
            <div className="text-xs text-slate-500 tabular-nums">{l.qty.toLocaleString("en-IN", { maximumFractionDigits: 3 })} {l.unit || <span className="text-amber-700">{l.unitRaw ? `“${l.unitRaw}”` : "no unit"}</span>} × ₹{inr(l.rate)} · GST {l.gst_pct}%{l.hsn ? ` · HSN ${l.hsn}` : ""}</div>
            {l.on && !UNITS.includes(l.unit) && <div className="mt-1 flex items-center gap-2 text-xs text-amber-800"><span>Choose the unit:</span><span className="w-28"><UnitSelect list={UNITS} blank="Select" value={l.unit} onChange={(u) => set(n, { unit: u })} /></span></div>}
          </div>
          <b className="tabular-nums whitespace-nowrap">₹{inr(lineAmount(l.qty, l.rate))}</b>
          {onEdit && <button type="button" className="btn btn-sm" onClick={() => onEdit(l)}>Edit</button>}
        </li>))}</ol>
      {onAdd && <div className="flex flex-wrap items-center gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy || on.length === 0} onClick={onAdd}>{busy ? "Adding…" : `Add ${on.length} item${on.length === 1 ? "" : "s"}`}</button></div>}
    </div>
  );
}

/** The ticked lines, or a message when one still needs its unit */
export function aiRows(lines: AiLine[]): { rows: { name: string; qty: number; unit: string; rate: number; gst_pct: number; hsn: string }[] } | { error: string } {
  const on = lines.filter((l) => l.on); const bad = on.find((l) => !UNITS.includes(l.unit));
  if (bad) return { error: `Choose the unit for ${bad.name}, or untick it.` };
  return { rows: on.map((l) => ({ name: l.name.replace(/\s+/g, " ").trim(), qty: l.qty, unit: l.unit, rate: l.rate, gst_pct: l.gst_pct, hsn: l.hsn })) };
}
