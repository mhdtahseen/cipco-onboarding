"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { GEMINI_MODEL } from "@/lib/billRead";

type Call = { id: string; created_at: string; user_id: string | null; status: string; input_tokens: number; output_tokens: number; thinking_tokens: number; total_tokens: number; usd: number; ms: number | null; error: string; file_type: string; bill_id: string | null };
const STATUS: Record<string, [string, string]> = { ok: ["Read", "text-green-700"], error: ["Failed", "text-red-700"], busy: ["Gemini busy", "text-amber-700"], running: ["Reading…", "text-slate-500"] };
const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

// Settings → Bill reading (Admin): Gemini on or off, the daily cap that keeps it inside the free tier, and every call with its tokens.
export default function AiUsage() {
  const [enabled, setEnabled] = useState(true); const [cap, setCap] = useState("200"); const [calls, setCalls] = useState<Call[]>([]); const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  async function load() {
    const sb = supabase(); const monthStart = istDay(new Date()).slice(0, 8) + "01";
    const [s, c, p] = await Promise.all([sb.from("ai_settings").select("*").maybeSingle(), sb.from("ai_calls").select("*").gte("created_at", `${monthStart}T00:00:00+05:30`).order("created_at", { ascending: false }).limit(3000), sb.from("user_profiles").select("user_id, full_name")]);
    if (s.error || c.error) { setErr(/ai_settings|ai_calls|schema cache|does not exist/i.test((s.error ?? c.error)!.message) ? "Run the 2026-12-gemini-bills.sql migration first." : (s.error ?? c.error)!.message); return; }
    if (s.data) { setEnabled(!!s.data.enabled); setCap(String(s.data.daily_cap)); }
    setCalls(((c.data ?? []) as Call[]).map((x) => ({ ...x, usd: Number(x.usd) })));
    setNames(Object.fromEntries(((p.data ?? []) as { user_id: string; full_name: string }[]).map((x) => [x.user_id, x.full_name])));
  }
  useEffect(() => { void load(); }, []);
  async function save() {
    const n = Number(cap); if (!(Number.isInteger(n) && n >= 0 && n <= 5000)) return setErr("The daily cap is a whole number from 0 to 5000.");
    setBusy(true); setErr(""); const { error } = await supabase().from("ai_settings").update({ enabled, daily_cap: n, updated_at: new Date().toISOString() }).eq("id", 1); setBusy(false);
    if (error) return setErr(error.message); setMsg("Saved ✓"); setTimeout(() => setMsg(""), 3000);
  }
  const today = istDay(new Date()); const counted = calls.filter((c) => c.status !== "busy");
  const sum = (l: Call[], k: "total_tokens" | "usd") => l.reduce((t, c) => t + Number(c[k] || 0), 0);
  const tdy = counted.filter((c) => istDay(new Date(c.created_at)) === today); const ok = calls.filter((c) => c.status === "ok");
  const tile = (label: string, value: string, sub: string) => <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">{label}</div><div className="text-xl font-semibold tabular-nums">{value}</div><div className="text-xs text-slate-500 tabular-nums">{sub}</div></div>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">The “✨ Read the bill” button on bill entry, and “✨ Fill in from documents” on an employee's page (Aadhaar, PAN and bank proof, one call per person), send the photos to Google Gemini ({GEMINI_MODEL}, free tier), which fills in the details for the person to check. Both share the daily cap. The cap below stops it before Google's free limits; nothing is charged while the Google project has no billing account. Free-tier data may be used by Google, so only bills are sent, never employee documents.</p>
      {err && <p className="warn">{err}</p>}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {tile("Today", `${tdy.length} / ${cap || 0}`, `bills read · ${sum(tdy, "total_tokens").toLocaleString("en-IN")} tokens`)}
        {tile("This month", String(counted.length), `${sum(counted, "total_tokens").toLocaleString("en-IN")} tokens`)}
        {tile("Cost this month", "₹0 (free)", `≈ $${sum(calls, "usd").toFixed(3)} on a paid plan`)}
        {tile("Per bill", ok.length ? Math.round(sum(ok, "total_tokens") / ok.length).toLocaleString("en-IN") : "—", ok.length ? `tokens · ${(ok.reduce((t, c) => t + (c.ms ?? 0), 0) / ok.length / 1000).toFixed(1)} s on average` : "no bills read yet")}
      </div>
      <div className="card !p-3 flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm min-h-11"><input type="checkbox" className="h-4 w-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Reading bills with Gemini is on</label>
        <div><label className="lbl">Daily cap (bills)</label><input className="inp !w-28" type="number" min="0" max="5000" step="1" value={cap} onChange={(e) => setCap(e.target.value)} /></div>
        <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>{msg && <span className="text-sm text-green-700">{msg}</span>}
        <p className="text-xs text-slate-500 basis-full">The day runs midnight to midnight, India time. At most 10 bills a minute, whatever the cap. A “Gemini busy” call means Google's free limit was hit; it does not count towards the cap.</p>
      </div>
      <div className="card !p-0 overflow-x-auto">
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500 border-b border-slate-200"><th className="p-2">When</th><th className="p-2">Who</th><th className="p-2">Result</th><th className="p-2 text-right">Input</th><th className="p-2 text-right">Output</th><th className="p-2 text-right">Total</th><th className="p-2 text-right">Time</th><th className="p-2 text-right">If paid</th></tr></thead>
          <tbody>{calls.slice(0, 100).map((c) => { const [label, cls] = STATUS[c.status] ?? [c.status, ""]; return (
            <tr key={c.id} className="border-b border-slate-100 align-top"><td className="p-2 whitespace-nowrap">{new Date(c.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td><td className="p-2">{(c.user_id && names[c.user_id]) || "—"}</td>
              <td className={`p-2 ${cls}`}>{label}{c.error && <div className="text-xs text-slate-500 max-w-72 break-words">{c.error.slice(0, 140)}</div>}</td>
              <td className="p-2 text-right tabular-nums">{c.input_tokens.toLocaleString("en-IN")}</td><td className="p-2 text-right tabular-nums">{(c.output_tokens + c.thinking_tokens).toLocaleString("en-IN")}</td><td className="p-2 text-right tabular-nums font-medium">{c.total_tokens.toLocaleString("en-IN")}</td>
              <td className="p-2 text-right tabular-nums">{c.ms != null ? `${(c.ms / 1000).toFixed(1)} s` : "—"}</td><td className="p-2 text-right tabular-nums">${c.usd.toFixed(4)}</td></tr>); })}
            {calls.length === 0 && <tr><td colSpan={8} className="p-3 text-slate-500">No bills read this month.</td></tr>}</tbody></table>
      </div>
    </div>
  );
}
