"use client";
import NotificationBell from "./NotificationBell";
import { usageEvent, useUsageBeacon } from "@/lib/usageBeacon";
import Logo from "./Logo";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { ROLE_LABEL, useRole } from "@/lib/roles";
import { loadMe, peekMe, resetMe } from "@/lib/me";
import { dropPush } from "@/lib/pushClient";
import PermissionPrompt from "./PermissionPrompt";
import NotificationGate from "./NotificationGate";
import { swrClear } from "@/lib/swr";
import { NAV_SECTIONS, itemFor, visibleItemsWith, type NavItem, type NavRole } from "@/lib/nav";
import { searchNav } from "@/lib/navSearch";
import { clearPerms, resetPerms, setShellLevel, usePerms } from "@/lib/perms";
import { Icon } from "./NavIcons";
import ThemeSwitch from "./ThemeSwitch";
import PermGuard from "./PermGuard";
import ActivityBar from "./ActivityBar";
import BusyButtons from "./BusyButtons";
import PullToRefresh from "./PullToRefresh";

// The frame around every signed-in page.
//  desktop (≥1280px): a sidebar with section headings, collapsible to an icon rail
//  tablet  (768–1279): a permanent icon rail; its menu button opens the full labelled menu
//  phone   (<768):     a top bar with a menu button, a bottom bar with the main pages + More, and a slide-out menu
//  single-purpose logins (a supervisor): no sidebar and no bottom bar, just the top bar
const BARE = ["/login", "/apply", "/join/", "/vendor/"];   // login, the public candidate form, the site joining link and the vendor page carry no app chrome

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (BARE.some((p) => path.startsWith(p))) return <>{children}</>;
  return <Shell path={path}>{children}</Shell>;
}

function NavList({ items, path, showLabels, collapsed, onNavigate }: { items: NavItem[]; path: string; showLabels: "always" | "wide"; collapsed?: boolean; onNavigate?: () => void }) {
  // Every section is a group you can fold: the one holding the current page is always open, the others remember what you opened.
  // In the icon rail nothing folds, so every icon stays reachable.
  const current = itemFor(path); const [opened, setOpened] = useState<string[]>([]);
  useEffect(() => { try { setOpened(JSON.parse(localStorage.getItem("cipco_nav_groups") || "[]")); } catch { /* storage unavailable */ } }, []);
  const toggle = (s: string, open: boolean) => { const next = open ? opened.filter((x) => x !== s) : [...opened, s]; setOpened(next); try { localStorage.setItem("cipco_nav_groups", JSON.stringify(next)); } catch { /* ignore */ } };
  const label = showLabels === "always" ? "" : collapsed ? "hidden" : "hidden xl:inline";
  const row = (i: NavItem) => { const on = current?.href === i.href; return (
    <Link key={i.href} href={i.href} onClick={onNavigate} title={i.label} aria-current={on ? "page" : undefined}
      className={`flex items-center gap-3 rounded-lg px-3 min-h-11 text-sm ${showLabels === "wide" ? (collapsed ? "justify-center" : "justify-center xl:justify-start") : ""} ${on ? "bg-blue-50 text-blue-800 font-semibold" : "text-slate-600 hover:bg-slate-100"}`}>
      <Icon name={i.icon} /><span className={label}>{i.label}</span>
    </Link>); };
  const divider = <div className={`mx-3 my-2 border-t border-slate-100 ${showLabels === "always" ? "" : collapsed ? "" : "xl:hidden"}`} />;
  const groups = NAV_SECTIONS.map((s) => ({ s, list: items.filter((i) => i.section === s) })).filter((g) => g.list.length);
  // a long menu (Admin) gets a search box: forgiving of typos and related words (lib/navSearch.ts). "/" jumps to it, Enter opens the first match.
  const router = useRouter(); const [q, setQ] = useState(""); const box = useRef<HTMLInputElement>(null); const searchable = items.length > 10 && !(showLabels === "wide" && collapsed);
  const extra: NavItem[] = items.some((i) => i.href === "/users") ? [{ href: "/company", label: "Company", icon: "building", section: "Admin", roles: ["admin"], paths: ["/company"] }] : [];
  const hits = q.trim() ? searchNav([...items, ...extra], q) : null;
  useEffect(() => {
    if (!searchable) return;
    const key = (e: KeyboardEvent) => { const el = e.target as HTMLElement; if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(el.tagName) && !el.isContentEditable && box.current?.offsetParent) { e.preventDefault(); box.current.focus(); } };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [searchable]);
  const search = searchable && (
    <div className={`sticky z-10 bg-white px-1 pb-2 ${showLabels === "always" ? "-top-3 -mt-3 pt-3" : "-top-2 -mt-2 pt-2 hidden xl:block"}`}>   {/* stays at the top while the menu scrolls, covering the panel's padding */}
      <input ref={box} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the menu  ( / )" aria-label="Search the menu" className="inp !min-h-9 !py-1.5 !text-sm"
        onKeyDown={(e) => { if (e.key === "Enter" && hits?.[0]) { router.push(hits[0].href); setQ(""); onNavigate?.(); } if (e.key === "Escape") { setQ(""); (e.target as HTMLInputElement).blur(); } }} />
    </div>);
  if (hits) return (
    <nav aria-label="Main" className="space-y-0.5">{search}
      {hits.length ? hits.map((i) => <div key={i.href} onClick={() => setQ("")}>{row(i)}</div>) : <p className="px-3 py-2 text-sm text-slate-400">Nothing matches “{q.trim()}”.</p>}
    </nav>);
  return (
    <nav aria-label="Main" className="space-y-0.5">{search}
      {groups.map(({ s, list }, n) => {
        const few = items.length <= 6; const open = few || opened.includes(s) || current?.section === s; const folded = showLabels === "always" ? !open : !open && !collapsed;
        return (
          <div key={s}>
            {n > 0 && showLabels === "wide" && divider}
            <button type="button" onClick={() => toggle(s, open)} aria-expanded={open} disabled={few || current?.section === s}
              className={`w-full items-center justify-between rounded-lg px-3 min-h-9 text-[11px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600 disabled:hover:text-slate-400 ${showLabels === "always" ? "flex" : collapsed ? "hidden" : "hidden xl:flex"}`}>
              {s}<Icon name="chevron-down" className={`h-4 w-4 transition-transform ${open ? "" : "-rotate-90"}`} />
            </button>
            <div className={`grid transition-[grid-template-rows,visibility] duration-200 ease-out ${!folded ? "grid-rows-[1fr]" : showLabels === "always" ? "grid-rows-[0fr] invisible" : "grid-rows-[1fr] xl:grid-rows-[0fr] xl:invisible"}`}><div className="space-y-0.5 min-h-0 overflow-hidden">{list.map(row)}</div></div>
          </div>);
      })}
    </nav>
  );
}

// The server's clock in India time, in the profile menu: the app's rules (reminders, the 08:30 JSL send, which day an entry belongs to) run on it, not on the
// phone's clock. Asked once when the menu opens, then it ticks here; a phone whose own clock is more than a minute off is told so.
function ServerTime() {
  const [off, setOff] = useState<number | null>(null); const [, tick] = useState(0);
  useEffect(() => {
    let live = true; const t0 = Date.now();
    fetch("/api/time").then((r) => (r.ok ? r.json() : null)).then((j) => { if (live && j?.now) setOff(j.now + (Date.now() - t0) / 2 - Date.now()); }).catch(() => {});
    const id = window.setInterval(() => tick((n) => n + 1), 1000); return () => { live = false; window.clearInterval(id); };
  }, []);
  if (off === null) return <div className="px-3 py-2 text-xs text-slate-400 border-b border-slate-100">Server time…</div>;
  const now = new Date(Date.now() + off), drift = Math.round(Math.abs(off) / 60000);
  return (
    <div className="px-3 py-2 border-b border-slate-100 text-xs text-slate-500" title="The app's reminders and dates run on this clock (India time)">
      <div className="flex items-baseline gap-2"><span className="flex-1">Server time</span><span className="font-medium text-slate-700 tabular-nums">{now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} IST</span></div>
      <div className="flex items-baseline gap-2"><span className="flex-1">{now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>{drift >= 1 && <span className="text-amber-700">this device's clock is {drift} min {off > 0 ? "behind" : "ahead"}</span>}</div>
    </div>);
}

function Account({ email, name, role }: { email: string; name: string; role: string | null }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null); const router = useRouter();
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const who = role ? ROLE_LABEL[role] : "";
  async function signOut() { await usageEvent("sign_out"); await dropPush(); await supabase().auth.signOut(); resetMe(); resetPerms(); swrClear(); router.push("/login"); router.refresh(); }
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" onClick={() => setOpen(!open)} className="flex items-center gap-2 rounded-full p-1 md:pr-2 hover:bg-slate-100 touch-manipulation min-h-11">
        <span className="h-9 w-9 rounded-full bg-[#1e4fa3] text-white grid place-items-center text-sm font-semibold">{(name || email || "?")[0].toUpperCase()}</span>
        <span className="hidden md:block text-left leading-tight"><span className="block text-xs text-slate-700 max-w-40 truncate">{name || email || "…"}</span><span className="block text-[11px] text-slate-400">{who}</span></span>
        <Icon name="chevron-down" className="hidden md:block h-4 w-4 text-slate-400" />
      </button>
      {open && <div role="menu" className="pop-in absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-lg p-2 z-50">
        <div className="px-3 py-2 border-b border-slate-100"><div className="text-sm font-medium break-all">{name || email}</div>{name && <div className="text-xs text-slate-500 break-all">{email}</div>}<div className="text-xs text-slate-500">{who}</div></div>
        {(role === "admin" || role === "staff") && <ServerTime />}
        {role === "admin" && <Link href="/company" role="menuitem" onClick={() => setOpen(false)} className="w-full flex items-center gap-2 px-3 min-h-11 rounded-lg text-sm hover:bg-slate-100"><Icon name="building" className="h-4 w-4" />Company<span className="ml-auto text-[11px] text-slate-400">details &amp; documents</span></Link>}
        <ThemeSwitch />
        <button type="button" role="menuitem" onClick={signOut} className="w-full flex items-center gap-2 px-3 min-h-11 mt-1 border-t border-slate-100 rounded-lg text-sm text-left hover:bg-slate-100"><Icon name="logout" className="h-4 w-4" />Sign out</button>
      </div>}
    </div>
  );
}

function Shell({ path, children }: { path: string; children: React.ReactNode }) {
  const router = useRouter(); const { role } = useRole(); const [email, setEmail] = useState(peekMe()?.email ?? ""); const [name, setName] = useState(peekMe()?.name ?? ""); const [practice, setPracticeOn] = useState(peekMe()?.practice ?? false); const [collapsed, setCollapsed] = useState(false); const [drawer, setDrawer] = useState(false); const [hint, setHint] = useState<"min" | "full">("full");
  const closeRef = useRef<HTMLButtonElement>(null);
  const perms = usePerms(); const items = visibleItemsWith(role, perms.matrix);
  useUsageBeacon(!!role && role !== "none", path);   // the Admin's activity log: when the app is open and on screen, and which page
  // opened from a phone / desktop notification (?nid=…, src/lib/pushDispatch.ts): that update is marked read, and the address tidied
  useEffect(() => { const u = new URL(window.location.href); const nid = u.searchParams.get("nid"); if (!nid) return; u.searchParams.delete("nid"); window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    if (/^[0-9a-f-]{36}$/.test(nid)) void supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", nid).is("read_at", null).then(() => {}, () => {}); }, [path]);
  const minimal = role ? items.length <= 1 : hint === "min";   // a single-purpose login gets no sidebar or bottom bar
  const item = itemFor(path); const title = path === "/no-access" ? "No access" : path === "/company" ? "Company" : item?.label ?? "CIPCO Operations";

  // the name comes from the Users page; the email shows until one is set
  useEffect(() => { let alive = true; loadMe().then((me) => { if (alive && me) { setEmail(me.email); setName(me.name); setPracticeOn(me.practice); } }).catch(() => { /* the shell still works without a name */ }); return () => { alive = false; }; }, []);
  useEffect(() => { try { setCollapsed(localStorage.getItem("cipco_nav_collapsed") === "1"); if (localStorage.getItem("cipco_nav_min") === "1") setHint("min"); } catch { /* storage unavailable */ } }, []);
  useEffect(() => { if (role) try { localStorage.setItem("cipco_nav_min", items.length <= 1 ? "1" : "0"); } catch { /* ignore */ } }, [role, items.length]);
  useEffect(() => { setDrawer(false); }, [path]);
  // the page you are on stays in view in the sidebar (its list is taller than a tablet screen)
  const sideRef = useRef<HTMLDivElement>(null);
  useEffect(() => { sideRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" }); }, [path]);
  // each screen names its browser tab ("Payroll · CIPCO Operations") so tabs, history and bookmarks are tell-apart-able
  useEffect(() => { const l = itemFor(path)?.label; document.title = l ? `${l} · CIPCO Operations` : "CIPCO Operations"; }, [path]);
  const viewOnly = role === "viewer";   // the read-only role: edit controls are hidden everywhere (globals.css) and anything that slips through is refused (supabase/client.ts)
  const pageModule = itemFor(path)?.module; const pageLevel = !role ? "full" : pageModule ? perms.open(pageModule) : viewOnly ? "view" : "full";
  useEffect(() => { setShellLevel(viewOnly ? "view" : pageLevel); return () => clearPerms(); }, [pageLevel, viewOnly]);   // the save and delete controls, and what the browser lets through, follow the person's level in the module on show
  useEffect(() => {   // slide-out menu: Escape closes, the page behind does not scroll, and it closes if the window grows to desktop size
    if (!drawer) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false); };
    const mq = window.matchMedia("(min-width: 1280px)"); const wide = () => mq.matches && setDrawer(false);
    document.addEventListener("keydown", key); mq.addEventListener("change", wide); document.body.style.overflow = "hidden"; closeRef.current?.focus();
    return () => { document.removeEventListener("keydown", key); mq.removeEventListener("change", wide); document.body.style.overflow = ""; };
  }, [drawer]);

  async function signOut() { await usageEvent("sign_out"); await dropPush(); await supabase().auth.signOut(); resetMe(); resetPerms(); swrClear(); router.push("/login"); router.refresh(); }
  const toggleSide = () => { if (window.matchMedia("(min-width: 1280px)").matches) { const v = !collapsed; setCollapsed(v); try { localStorage.setItem("cipco_nav_collapsed", v ? "1" : "0"); } catch { /* ignore */ } } else setDrawer(true); };
  const barItems = items.filter((i) => i.bar === true || (Array.isArray(i.bar) && !!role && i.bar.includes(role as NavRole))).slice(0, 4);
  const crumb = item ? <><span className="text-slate-400 hidden md:inline">{item.section}</span><span className="text-slate-300 hidden md:inline"> › </span><span className="font-semibold text-slate-800">{item.label}</span></> : <span className="font-semibold text-slate-800">{title}</span>;

  return (
    <div className={`min-h-screen ${minimal ? "" : "shell-has-bar"}`}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:bg-white focus:px-3 focus:py-2 focus:rounded-lg focus:shadow">Skip to content</a>
      <NotificationGate role={role} />
      <PermGuard /><ActivityBar /><BusyButtons /><PullToRefresh />
      {!minimal && <PermissionPrompt role={role} />}

      {!minimal && <aside aria-label="Sidebar" className={`hidden md:flex flex-col fixed top-0 left-0 h-dvh z-30 bg-white border-r border-slate-200 print:hidden transition-[width] duration-200 ease-out ${collapsed ? "w-16" : "w-16 xl:w-64"}`}>
        <div className={`h-14 shrink-0 flex items-center gap-2 border-b border-slate-100 px-3 ${collapsed ? "justify-center" : "justify-center xl:justify-between"}`}>
          <Link href="/" aria-label="CIPCO home" className={`items-center gap-2 min-w-0 ${collapsed ? "hidden" : "hidden xl:flex"}`}><Logo className="h-7 w-auto" /><span className="text-sm font-semibold text-slate-500">Operations</span></Link>
          <button type="button" onClick={toggleSide} aria-label={collapsed ? "Expand sidebar" : "Menu"} title={collapsed ? "Expand sidebar" : "Menu"} className="h-10 w-10 grid place-items-center rounded-lg text-slate-500 hover:bg-slate-100 touch-manipulation"><Icon name={collapsed ? "chevron-right" : "menu"} /></button>
        </div>
        <div ref={sideRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-2"><NavList items={items} path={path} showLabels="wide" collapsed={collapsed} /></div>
        {!collapsed && <div className="hidden xl:block p-3 border-t border-slate-100"><button type="button" onClick={toggleSide} className="w-full flex items-center gap-2 px-3 min-h-10 rounded-lg text-xs text-slate-500 hover:bg-slate-100"><Icon name="chevron-left" className="h-4 w-4" />Collapse</button></div>}
      </aside>}

      <div className={`transition-[padding] duration-200 ease-out ${minimal ? "" : collapsed ? "md:pl-16" : "md:pl-16 xl:pl-64"}`}>
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 flex items-center gap-2 px-3 sm:px-4 print:hidden">
          {!minimal && <button type="button" onClick={() => setDrawer(true)} aria-label="Open menu" className="md:hidden h-11 w-11 -ml-1 grid place-items-center rounded-lg text-slate-600 hover:bg-slate-100 touch-manipulation"><Icon name="menu" /></button>}
          <Link href="/" aria-label="CIPCO home" className={`shrink-0 items-center gap-2 ${minimal ? "flex" : "hidden"}`}><Logo className="h-7 w-auto" /></Link>
          <div className="min-w-0 flex-1 truncate text-sm">{crumb}</div>
          <NotificationBell />
          <Account email={email} name={name} role={role} />
        </header>
        {practice && <div role="status" data-practice className="print:hidden sticky top-14 z-10 bg-amber-100 border-b border-amber-200 text-amber-950 text-xs sm:text-sm px-4 py-2 text-center">🧪 <b>Practice mode</b>: try anything you like. Nothing you change is saved, sent or uploaded. Refresh the page to start again.</div>}
        {viewOnly && <div role="status" className="print:hidden bg-blue-50 border-b border-blue-100 text-blue-900 text-xs sm:text-sm px-4 py-2 text-center">👁 View-only access: you can look at everything, but nothing can be changed.</div>}
        <main id="main" className="max-w-6xl mx-auto px-4 py-4 sm:py-6">{children}</main>
        {!minimal && <div className="md:hidden h-[var(--bottom-nav-h,0px)]" aria-hidden />}
      </div>

      {!minimal && <nav aria-label="Quick links" className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)] print:hidden">
        <div className="grid h-14" style={{ gridTemplateColumns: `repeat(${barItems.length + 1}, minmax(0, 1fr))` }}>
          {barItems.map((i) => { const on = item?.href === i.href; return (
            <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined} className={`flex flex-col items-center justify-center gap-0.5 text-[11px] touch-manipulation ${on ? "text-blue-800 font-semibold" : "text-slate-500"}`}><Icon name={i.icon} className="h-6 w-6" /><span className="max-w-full truncate px-1">{i.label}</span></Link>); })}
          <button type="button" onClick={() => setDrawer(true)} aria-label="More" className="flex flex-col items-center justify-center gap-0.5 text-[11px] text-slate-500 touch-manipulation"><Icon name="grid" className="h-6 w-6" /><span>More</span></button>
        </div>
      </nav>}

      <div className="overlay z-50 xl:hidden print:hidden" data-open={drawer} role="dialog" aria-modal="true" aria-label="Menu">
        <div className="overlay-bg bg-slate-900/40" onClick={() => setDrawer(false)} />
        <div className="overlay-panel from-left absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-xl flex flex-col pt-[env(safe-area-inset-top)]">
          <div className="h-14 shrink-0 px-4 flex items-center gap-2 border-b border-slate-100"><Logo className="h-7 w-auto" /><span className="text-sm font-semibold text-slate-500">Operations</span>
            <button ref={closeRef} type="button" onClick={() => setDrawer(false)} aria-label="Close menu" className="ml-auto h-11 w-11 -mr-2 grid place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><Icon name="x" /></button></div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3"><NavList items={items} path={path} showLabels="always" onNavigate={() => setDrawer(false)} /></div>
          <div className="border-t border-slate-100 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"><div className="px-3 pb-2"><div className="text-sm font-medium break-all">{name || email}</div>{name && <div className="text-xs text-slate-500 break-all">{email}</div>}<div className="text-xs text-slate-500">{role ? ROLE_LABEL[role] : ""}</div></div><ThemeSwitch /><button type="button" onClick={signOut} className="w-full flex items-center gap-3 px-3 min-h-11 rounded-lg text-sm text-slate-600 hover:bg-slate-100"><Icon name="logout" />Sign out</button></div>
        </div>
      </div>
    </div>
  );
}
