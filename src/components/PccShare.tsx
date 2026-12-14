"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

type Share = { id: string; token: string; created_at: string; expires_at: string; revoked_at: string | null; opens: number; last_opened_at: string | null; with_pan: boolean };
const time = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

// Police verification form by link (2026-12-form-shares.sql): anyone with the link can view and download it for 1 hour; Terminate ends it at once.
// Uses the PAN tick and gate-pass project chosen above on the Forms tab. Admin and Operations only.
export default function PccShare({ employeeId, project, pan }: { employeeId: string; project: string; pan: boolean }) {
  const [list, setList] = useState<Share[]>([]); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [copied, setCopied] = useState(""); const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    const { data, error } = await supabase().from("form_shares").select("id, token, created_at, expires_at, revoked_at, opens, last_opened_at, with_pan").eq("employee_id", employeeId).order("created_at", { ascending: false }).limit(10);
    if (error) { setMsg(/form_shares|schema cache/i.test(error.message) ? "Sharing needs the 2026-12-form-shares.sql migration." : error.message); return; }
    setList((data || []) as Share[]);
  }, [employeeId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const url = (t: string) => `${location.origin}/api/share/${t}`;
  const copy = async (s: Share) => { try { await navigator.clipboard.writeText(url(s.token)); setCopied(s.id); setTimeout(() => setCopied(""), 2000); } catch { setMsg("Copy did not work: select the link and copy it."); } };
  const make = async () => {
    setBusy(true); setMsg("");
    const { data, error } = await supabase().rpc("form_share_create", { p_employee: employeeId, p_project: project || null, p_pan: pan });
    setBusy(false); if (error) { setMsg(/form_share_create|schema cache/i.test(error.message) ? "Sharing needs the 2026-12-form-shares.sql migration." : error.message); return; }
    await load(); if (data) copy(data as Share);
  };
  const end = async (s: Share) => {
    if (!confirm("End this link now? Anyone who has it will no longer be able to open the form.")) return;
    const { error } = await supabase().rpc("form_share_revoke", { p_id: s.id }); if (error) { setMsg(error.message); return; } load();
  };
  const live = (s: Share) => !s.revoked_at && Date.parse(s.expires_at) > now;
  return (
    <div className="border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><div className="font-semibold">Share the police verification form</div><div className="text-sm text-slate-500">Anyone with the link can view and download the filled form. It works for 1 hour, or until you terminate it.</div></div>
        <button className="btn" disabled={busy} onClick={make}>{busy ? "Making…" : "Make a link"}</button>
      </div>
      {msg && <p className="warn">{msg}</p>}
      {list.length > 0 && <ul className="divide-y divide-slate-100 text-sm">
        {list.map((s) => { const on = live(s); return (
          <li key={s.id} className="py-2 flex flex-wrap items-center gap-2">
            <span className={`text-xs px-2 py-0.5 rounded-full ${on ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{on ? "Active" : s.revoked_at ? "Terminated" : "Expired"}</span>
            <span className="text-slate-600">Made {time(s.created_at)} · {s.revoked_at ? `ended ${time(s.revoked_at)}` : `${on ? "until" : "ended"} ${time(s.expires_at)}`}{s.with_pan ? " · with PAN" : ""} · opened {s.opens}×</span>
            {on && <span className="ml-auto flex gap-2">
              <button className="btn" onClick={() => copy(s)}>{copied === s.id ? "Copied ✓" : "Copy link"}</button>
              <button className="btn !text-red-700" onClick={() => end(s)}>Terminate</button>
            </span>}
            {on && <input readOnly className="inp text-xs w-full" value={url(s.token)} onFocus={(e) => e.target.select()} />}
          </li>); })}
      </ul>}
    </div>
  );
}
