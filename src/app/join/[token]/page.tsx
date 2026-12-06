"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";

// The site joining link (QR at the site office; 2026-12-new-joiners.sql). No login: the joiner gives their name, phone, email, trade and joining
// date, then goes on to the usual self-fill form (/apply/<token>) for the rest and their documents. The site supervisor then confirms they joined.
const TRADES = ["Rigger", "Fitter", "Welder", "Helper", "Gas cutter", "Grinder", "Electrician", "Crane operator", "Driver", "Supervisor", "Site engineer", "Safety officer", "Storekeeper"];

export default function JoinPage() {
  const { token } = useParams<{ token: string }>(); const router = useRouter();
  const [site, setSite] = useState<{ project: string; location: string | null } | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", phone: "", email: "", trade: "", join: istToday() }); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  useEffect(() => { (async () => { const { data } = await supabase().rpc("join_link_get", { p_token: token }); setSite((data as { project: string; location: string | null } | null) ?? null); })(); }, [token]);
  async function go() {
    setErr(""); if (!f.name.trim()) return setErr("Enter your full name. / अपना पूरा नाम लिखें।"); if (!f.phone.trim()) return setErr("Enter your mobile number. / अपना मोबाइल नंबर लिखें।");
    setBusy(true); const { data, error } = await supabase().rpc("join_start", { p_token: token, p_name: f.name, p_phone: f.phone, p_email: f.email, p_designation: f.trade, p_join_date: f.join });
    if (error) { setBusy(false); return setErr(error.message); }
    router.replace(`/apply/${data as string}`);
  }
  const shell = (body: React.ReactNode) => <main className="min-h-screen bg-slate-50 px-4 py-6"><div className="mx-auto max-w-md space-y-4"><div className="text-sm font-semibold text-[#1e4fa3]">CIPCO</div>{body}</div></main>;
  if (site === undefined) return shell(<div className="card"><div className="skeleton h-24 w-full" /></div>);
  if (!site) return shell(<div className="card"><h1 className="font-bold text-lg">This joining link is not active</h1><p className="text-sm text-slate-600 mt-1">Please ask the site supervisor for the current QR.<br />कृपया साइट सुपरवाइज़र से नया QR माँगें।</p></div>);
  return shell(<div className="card space-y-3">
    <div><h1 className="font-bold text-lg">Joining {site.project}{site.location ? `, ${site.location}` : ""}</h1><p className="text-sm text-slate-600">Start here; next you fill in your details and upload your Aadhaar, PAN and bank passbook.<br />यहाँ से शुरू करें; फिर अपनी जानकारी भरें और आधार, PAN व बैंक पासबुक अपलोड करें।</p></div>
    <div><label className="lbl">Full name (as on Aadhaar) / पूरा नाम</label><input className="inp" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
    <div><label className="lbl">Mobile number / मोबाइल नंबर</label><input className="inp" type="tel" inputMode="tel" autoComplete="tel" maxLength={14} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
    <div><label className="lbl">Email (if any) / ईमेल</label><input className="inp" type="email" inputMode="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
    <div><label className="lbl">Trade / काम</label><input className="inp" list="trades" value={f.trade} onChange={(e) => setF({ ...f, trade: e.target.value })} placeholder="e.g. Rigger" /><datalist id="trades">{TRADES.map((t) => <option key={t} value={t} />)}</datalist></div>
    <div><label className="lbl">Joining date / जॉइनिंग की तारीख</label><input className="inp" type="date" value={f.join} onChange={(e) => setF({ ...f, join: e.target.value })} /></div>
    {err && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{err}</p>}
    <button className="btn btn-primary w-full justify-center" disabled={busy} onClick={go}>{busy ? "Please wait…" : "Continue / आगे बढ़ें"}</button>
  </div>);
}
