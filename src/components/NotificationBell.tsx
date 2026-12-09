"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { ago, categoryLabel, type Notif } from "@/lib/notifications";
import { Icon } from "./NavIcons";

// The bell in the header: how many updates are unread, and the latest ones; tapping one marks it read and opens its screen.
// New updates arrive live (Supabase Realtime on the person's own rows), with a check every 2 minutes and on coming back to the tab in case the live link drops.
// Before 2026-12-notifications.sql is run the bell does not show.
export default function NotificationBell() {
  const router = useRouter(); const [items, setItems] = useState<Notif[]>([]); const [unread, setUnread] = useState(0); const [ok, setOk] = useState(false); const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const sb = supabase();
    const [list, n] = await Promise.all([sb.from("notifications").select("id, category, title, body, url, project_id, created_at, read_at, urgent").order("created_at", { ascending: false }).limit(10),
      sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null)]);
    if (list.error) { setOk(false); return; }
    setOk(true); setItems((list.data || []) as Notif[]); setUnread(n.count ?? 0);
  }, []);
  useEffect(() => {
    load(); const sb = supabase(); let ch: ReturnType<typeof sb.channel> | null = null;
    (async () => { const { data } = await sb.auth.getUser(); const uid = data.user?.id; if (!uid) return;
      ch = sb.channel(`notif-${uid}`).on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, () => load()).subscribe(); })();
    const t = setInterval(load, 120000); const vis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); if (ch) sb.removeChannel(ch); };
  }, [load]);
  useEffect(() => { if (!open) return; const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc); return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); }; }, [open]);
  if (!ok) return null;
  async function go(n: Notif) {
    setOpen(false); if (!n.read_at) { setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x))); setUnread((u) => Math.max(0, u - 1)); await supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id); }
    router.push(n.url || "/");
  }
  async function readAll() { await supabase().rpc("notif_mark_all"); load(); }
  return (
    <div ref={box} className="relative" data-bell>
      <button type="button" onClick={() => setOpen(!open)} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-expanded={open} className="relative h-10 w-10 grid place-items-center rounded-lg text-slate-600 hover:bg-slate-100 touch-manipulation">
        <Icon name="bell" />{unread > 0 && <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold grid place-items-center leading-none" aria-hidden>{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && <div role="dialog" aria-label="Notifications" className="pop-in absolute right-0 top-11 z-40 w-[22rem] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-100"><span className="font-semibold text-sm flex-1">Notifications</span>{unread > 0 && <button type="button" className="text-xs text-blue-700 underline" onClick={readAll}>Mark all read</button>}</div>
        <ul className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">{items.map((n) => <li key={n.id}>
          <button type="button" onClick={() => go(n)} className={`w-full text-left px-3 py-2.5 hover:bg-slate-50 flex gap-2.5 ${n.read_at ? "" : "bg-blue-50/40"}`}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : n.urgent ? "bg-rose-500" : "bg-blue-600"}`} />
            <span className="min-w-0 flex-1"><span className={`block text-sm leading-snug ${n.read_at ? "text-slate-700" : "font-medium text-slate-900"}`}>{n.title}</span>{n.body && <span className="block text-xs text-slate-500 line-clamp-2">{n.body}</span>}
              <span className="block text-[11px] text-slate-400 mt-0.5">{categoryLabel(n.category)} · {ago(n.created_at)}</span></span></button></li>)}
          {!items.length && <li className="px-3 py-6 text-center text-sm text-slate-500">No notifications yet.</li>}</ul>
        <Link href="/notifications" onClick={() => setOpen(false)} className="block text-center text-sm text-blue-700 py-2.5 border-t border-slate-100 hover:bg-slate-50">See all and settings</Link>
      </div>}
    </div>
  );
}
