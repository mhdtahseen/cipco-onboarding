"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { NOTIF_CATEGORIES, ago, categoryLabel, type Notif } from "@/lib/notifications";
import { PageLoader } from "@/components/Loader";
import { enablePush, isIOS, isStandalone, notifPermission, pushSupported, subscribePush } from "@/lib/pushClient";

// Every update for the signed-in person (the last 90 days of read ones, everything unread), by category, with what each category does for them:
// shown here and on the phone, here only, or not at all (2026-12-notifications.sql). Everyone signed in can open this page.
type Mode = "push" | "inapp" | "off";
const MODES: [Mode, string][] = [["push", "Here and on my phone"], ["inapp", "Here only"], ["off", "Off"]];
const PAGE = 50;

export default function NotificationsPage() {
  const router = useRouter(); const [rows, setRows] = useState<Notif[] | null>(null); const [err, setErr] = useState(""); const [cat, setCat] = useState(""); const [unreadOnly, setUnreadOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE); const [more, setMore] = useState(false); const [prefs, setPrefs] = useState<Record<string, Mode>>({}); const [tab, setTab] = useState<"all" | "settings">("all");
  const load = useCallback(async () => {
    let q = supabase().from("notifications").select("id, category, title, body, url, project_id, created_at, read_at, urgent").order("created_at", { ascending: false }).limit(limit + 1);
    if (cat) q = q.eq("category", cat); if (unreadOnly) q = q.is("read_at", null);
    const { data, error } = await q; if (error) { setErr(/notifications/.test(error.message) ? "Notifications are not set up in the database yet (2026-12-notifications.sql)." : error.message); setRows([]); return; }
    const all = (data || []) as Notif[]; setMore(all.length > limit); setRows(all.slice(0, limit));
  }, [cat, unreadOnly, limit]);
  useEffect(() => { const c = new URLSearchParams(window.location.search).get("cat"); if (c && NOTIF_CATEGORIES.some((x) => x.key === c)) setCat(c); }, []);   // a summary notification opens its category
  useEffect(() => { load(); }, [load]);
  useEffect(() => { (async () => { const { data } = await supabase().from("notification_prefs").select("category, mode"); setPrefs(Object.fromEntries(((data || []) as { category: string; mode: Mode }[]).map((p) => [p.category, p.mode]))); })(); }, []);
  async function open(n: Notif) { if (!n.read_at) await supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id); router.push(n.url || "/"); }
  async function readAll() { await supabase().rpc("notif_mark_all"); load(); }
  async function setMode(category: string, mode: Mode) {
    setPrefs((p) => ({ ...p, [category]: mode })); const sb = supabase(); const { data: u } = await sb.auth.getUser(); if (!u.user) return;
    const { error } = mode === "push" ? await sb.from("notification_prefs").delete().eq("category", category).eq("user_id", u.user.id) : await sb.from("notification_prefs").upsert({ user_id: u.user.id, category, mode, updated_at: new Date().toISOString() });
    if (error) setErr(error.message);
  }
  if (rows === null) return <PageLoader />;
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap items-end gap-3"><div className="flex-1 min-w-[12rem]"><h1 className="text-xl font-semibold">Notifications</h1><p className="text-sm text-slate-500">Updates for you, by what you look after. Tap one to open it.</p></div>
        {tab === "all" && unread > 0 && <button className="btn" onClick={readAll}>Mark all read</button>}</div>
      <div role="tablist" className="flex border-b border-slate-200"><button role="tab" aria-selected={tab === "all"} className={`tab ${tab === "all" ? "tab-on" : ""}`} onClick={() => setTab("all")}>All</button><button role="tab" aria-selected={tab === "settings"} className={`tab ${tab === "settings" ? "tab-on" : ""}`} onClick={() => setTab("settings")}>Settings</button></div>
      {err && <p className="warn" role="alert">{err}</p>}
      {tab === "all" && <>
        <div className="flex flex-wrap items-center gap-2"><button className={`chip ${!cat ? "chip-on" : ""}`} onClick={() => setCat("")}>All</button>{NOTIF_CATEGORIES.map((c) => <button key={c.key} className={`chip ${cat === c.key ? "chip-on" : ""}`} onClick={() => setCat(c.key)}>{c.label}</button>)}
          <label className="ml-auto flex items-center gap-1.5 text-sm text-slate-600"><input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />Unread only</label></div>
        <ul className="card !p-0 divide-y divide-slate-100 overflow-hidden" data-notif-list>{rows.map((n) => <li key={n.id}>
          <button type="button" onClick={() => open(n)} className={`w-full text-left px-4 py-3 hover:bg-slate-50 flex gap-3 ${n.read_at ? "" : "bg-blue-50/40"}`}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : n.urgent ? "bg-rose-500" : "bg-blue-600"}`} />
            <span className="min-w-0 flex-1"><span className={`block text-sm ${n.read_at ? "text-slate-700" : "font-medium text-slate-900"}`}>{n.title}</span>{n.body && <span className="block text-sm text-slate-500">{n.body}</span>}
              <span className="block text-xs text-slate-400 mt-0.5">{categoryLabel(n.category)} · {ago(n.created_at)}</span></span></button></li>)}
          {!rows.length && <li className="px-4 py-10 text-center text-sm text-slate-500">{unreadOnly ? "Nothing unread." : "No notifications yet."}</li>}</ul>
        {more && <button className="btn" onClick={() => setLimit(limit + PAGE)}>Show more</button>}
      </>}
      {tab === "settings" && <ThisDevice />}
      {tab === "settings" && <section className="card space-y-1" data-notif-settings>
        <p className="text-sm text-slate-500 mb-2">What each kind of update does for you. You only get updates for what your role looks after. Phone notifications need notifications turned on for this app on your phone.</p>
        {NOTIF_CATEGORIES.map((c) => <div key={c.key} className="py-2.5 border-t border-slate-100 first:border-t-0 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 basis-56"><div className="text-sm font-medium">{c.label}</div><div className="text-xs text-slate-500">{c.about}</div></div>
          <select className="inp !w-auto" aria-label={`${c.label} notifications`} value={prefs[c.key] ?? "push"} onChange={(e) => setMode(c.key, e.target.value as Mode)}>{MODES.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</select></div>)}
      </section>}
    </div>
  );
}

/** This computer or phone: are notifications on here? Turn them on, or send a test. Desktop browsers (Chrome, Edge, Firefox, Safari on Mac) and phones alike. */
function ThisDevice() {
  const [state, setState] = useState<"checking" | "on" | "ask" | "blocked" | "unsupported" | "ios" | "failed">("checking"); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const check = useCallback(async () => {
    if (isIOS() && !isStandalone()) return setState("ios");
    if (!pushSupported()) return setState("unsupported");
    const p = notifPermission(); if (p === "default") return setState("ask"); if (p === "denied") return setState("blocked");
    setState((await subscribePush()) ? "on" : "failed");
  }, []);
  useEffect(() => { check(); const vis = () => { if (document.visibilityState === "visible") check(); }; document.addEventListener("visibilitychange", vis); return () => document.removeEventListener("visibilitychange", vis); }, [check]);
  async function turnOn() { setBusy(true); setMsg(""); const p = await enablePush(); setBusy(false); if (p === "denied") setMsg("The browser blocked it. Use the steps below to allow it."); check(); }
  async function test() {
    setBusy(true); setMsg(""); const r = await fetch("/api/notifications/test", { method: "POST" }); const j = await r.json().catch(() => ({})); setBusy(false);
    setMsg(!r.ok ? j.error || "Could not send." : j.devices ? `Sent to ${j.devices} device${j.devices === 1 ? "" : "s"}. It should appear in a few seconds.` : "No device is switched on for you yet. Turn notifications on first.");
  }
  const desktop = typeof navigator !== "undefined" && !/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
  const where = desktop ? "this computer" : "this phone";
  return (
    <section className="card space-y-2" data-this-device>
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold flex-1">Notifications on {where}</h2>
        <span className={`text-xs rounded-full px-2 py-0.5 ${state === "on" ? "bg-green-50 text-green-800" : state === "checking" ? "bg-slate-100 text-slate-500" : "bg-amber-50 text-amber-800"}`}>{state === "on" ? "On" : state === "checking" ? "Checking…" : state === "ask" ? "Not turned on" : state === "blocked" ? "Blocked" : state === "ios" ? "Needs the Home Screen app" : state === "failed" ? "Could not register" : "Not supported"}</span></div>
      {state === "on" && <p className="text-sm text-slate-600">Updates you choose to get on your phone also pop up on {where}, even when this tab is in the background. Clicking one opens it.</p>}
      {state === "ask" && <p className="text-sm text-slate-600">Turn them on to get a pop-up on {where} when something needs you, even when the app is in the background.</p>}
      {state === "blocked" && <div className="text-sm text-slate-600 space-y-1"><p>The browser has blocked notifications for this app. To allow them:</p>
        <ul className="list-disc pl-5 text-slate-500">{desktop ? <><li>Click the lock or settings icon at the left of the address bar.</li><li>Set <b>Notifications</b> to <b>Allow</b>, then reload this page.</li><li>On a Mac, also check System Settings → Notifications → your browser is allowed.</li></> : <><li>Open the browser&apos;s settings → Site settings → Notifications.</li><li>Find this app&apos;s address and set it to Allow, then come back here.</li></>}</ul></div>}
      {state === "ios" && <p className="text-sm text-slate-600">On an iPhone, notifications only work from the app on your Home Screen: tap Share → Add to Home Screen, open the app from there, then turn them on here.</p>}
      {state === "unsupported" && <p className="text-sm text-slate-600">This browser cannot show notifications. Use Chrome, Edge, Firefox, or Safari on a Mac.</p>}
      {state === "failed" && <p className="text-sm text-slate-600">Notifications are allowed, but this device could not be registered. Reload the page and try again.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {(state === "ask" || state === "failed") && <button className="btn btn-primary" disabled={busy} onClick={turnOn}>Turn on notifications on {where}</button>}
        {state === "on" && <button className="btn" disabled={busy} onClick={test}>{busy ? "Sending…" : "Send me a test notification"}</button>}
        {msg && <span className="text-sm text-slate-600" role="status">{msg}</span>}</div>
    </section>);
}
