import { createServerClient } from "@supabase/ssr";
import { REMEMBER_COOKIE, withLifetime } from "@/lib/supabase/session";
import { NextResponse, type NextRequest } from "next/server";
import { canAccessWith, landingFor, roleFromClaims, signedInAtMs } from "@/lib/nav";
import { normRole, type Level, type Matrix } from "@/lib/permissions";

// Roles change rarely, but every request needs one. Remembering it for a minute in this server's memory saves a database round trip per request
// (nothing is stored in the browser, so it cannot be tampered with). The database still enforces every read and write against the real role at once;
// this only affects which pages a person is sent to, so a role change reaches the page guard within a minute.
const ROLE_TTL_MS = 60_000; const roleCache = new Map<string, { role: string; at: number }>();
// "Sign everyone out" (2026-10-force-relogin.sql) saves a moment; a login session that began before it is turned away. Checked at most once a minute per server.
// It is also per person (admin_sign_out_user), so the answer is remembered per login.
const reloginCache = new Map<string, { at: number; ms: number | null }>();
async function reloginBefore(sb: { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> }, uid: string): Promise<number | null> {
  const hit = reloginCache.get(uid); if (hit && Date.now() - hit.at < ROLE_TTL_MS) return hit.ms;
  const { data, error } = await sb.rpc("relogin_before"); const ms = !error && typeof data === "string" ? Date.parse(data) : NaN;
  if (reloginCache.size > 500) reloginCache.clear();
  reloginCache.set(uid, { at: Date.now(), ms: Number.isFinite(ms) ? ms : null });   // before the migration is run the function does not exist: that simply means nobody is forced out
  return reloginCache.get(uid)!.ms;
}

// The permission matrix for a role (2026-11-role-permissions.sql), remembered for a minute like the role itself. null = the table does not exist yet: the built-in defaults apply.
const matrixCache = new Map<string, { m: Matrix | null; at: number }>();
async function matrixFor(sb: { from: (t: string) => any }, role: string): Promise<Matrix | null> {
  const r = normRole(role); if (r === "admin" || r === "none") return null;
  const hit = matrixCache.get(r); if (hit && Date.now() - hit.at < ROLE_TTL_MS) return hit.m;
  const { data, error } = await sb.from("role_permissions").select("module, level").eq("role", r);
  const rows = (data ?? []) as { module: string; level: Level }[];
  const m: Matrix | null = error || !rows.length ? null : Object.fromEntries(rows.map((x) => [x.module, x.level]));   // no rows at all = never configured: the defaults apply (an Admin who sets everything to None leaves explicit None rows)
  if (!error) { if (matrixCache.size > 20) matrixCache.clear(); matrixCache.set(r, { m, at: Date.now() }); }   // never remember a failed lookup
  return m;
}

// Keeps the Supabase session fresh and sends logged-out visitors to /login.
export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const sb = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        const remember = req.cookies.get(REMEMBER_COOKIE)?.value !== "0";
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, withLifetime(options as any, remember)));
      },
    },
  });
  // getClaims checks the signed login token on this server against the project's public key (cached after the first call), so there is no round trip to
  // Supabase on every request. It still refreshes an expired session. (getUser() asked Supabase "who is this?" on every single page and API call.)
  const { data: claims } = await sb.auth.getClaims(); const uid = (claims?.claims?.sub as string | undefined) || null;
  const isLogin = req.nextUrl.pathname.startsWith("/login");
  const isPublic = req.nextUrl.pathname.startsWith("/apply") || req.nextUrl.pathname.startsWith("/join/") || req.nextUrl.pathname.startsWith("/api/apply") || req.nextUrl.pathname.startsWith("/vendor/") || req.nextUrl.pathname.startsWith("/api/vendor/") || req.nextUrl.pathname.startsWith("/api/cron/") || req.nextUrl.pathname.startsWith("/api/jsl-worker/") || req.nextUrl.pathname.startsWith("/api/slip/") || req.nextUrl.pathname.startsWith("/api/doc/") || req.nextUrl.pathname.startsWith("/api/photo/") || req.nextUrl.pathname.startsWith("/api/cdoc/") || req.nextUrl.pathname.startsWith("/api/share/");   // candidate self-fill links; a vehicle operator's page proves itself with its link and PIN (2026-11-transport-vendor-portal.sql); the scheduled day check proves itself with a secret; a salary slip, letter, ESIC photo or company document link proves itself with its signed, expiring token
  if (isPublic) return res;
  if (!uid && !isLogin) return NextResponse.redirect(new URL("/login", req.url));
  if (!uid) return res;

  // Signed in before the "sign everyone out" moment: end that session now (renewing a token quietly does not get around it) and ask for a fresh sign-in.
  const began = signedInAtMs(claims?.claims), epoch = began === null ? null : await reloginBefore(sb as any, uid);
  if (epoch !== null && began !== null && began < epoch) {
    await sb.auth.signOut();
    if (isLogin) return res;
    const out = req.nextUrl.pathname.startsWith("/api/") ? NextResponse.json({ error: "Please sign in again." }, { status: 401 }) : NextResponse.redirect(new URL("/login", req.url));
    res.cookies.getAll().forEach((c) => out.cookies.set(c)); return out;
  }

  // Roles: admin / staff / supervisor / none. If the roles table does not exist yet (migration not run) treat everyone as admin.
  const path = req.nextUrl.pathname; const isApi = path.startsWith("/api/");
  // Best source first: the role inside the verified login token (the database hook puts it there; see 2026-10-role-in-login-token.sql): no lookup at all.
  // Without it (hook not switched on, or a token from before it was) fall back to the remembered or looked-up role.
  let role: string; const claimRole = roleFromClaims(claims?.claims); const hit = roleCache.get(uid);
  if (claimRole) role = claimRole;
  else if (hit && Date.now() - hit.at < ROLE_TTL_MS) role = hit.role;
  else {
    const { data: rr, error } = await sb.from("user_roles").select("role").eq("user_id", uid).maybeSingle();
    // Only a missing roles table (migration never run) falls back to Admin. Any other failure (outage, wiring) must not hand out Admin: show the no-access page.
    const tableMissing = !!error && (error.code === "42P01" || error.code === "PGRST205");
    if (error && !tableMissing) return isApi ? NextResponse.json({ error: "We can't check your access right now. Please try again in a moment." }, { status: 503 }) : path === "/no-access" ? res : NextResponse.redirect(new URL(`/no-access?why=unavailable&from=${encodeURIComponent(path)}`, req.url));
    role = error ? "admin" : rr?.role ?? "none";
    if (!error) { if (roleCache.size > 500) roleCache.clear(); roleCache.set(uid, { role, at: Date.now() }); }   // never remember a failed lookup
  }
  const matrix = await matrixFor(sb as any, role);
  const home = landingFor(role, matrix);   // this role's landing page (nav.ts LANDING), or the first page it can open
  // Planned downtime: set APP_MAINTENANCE=1 in the hosting settings; everyone except Admin sees the no-access page until it is removed.
  if (process.env.APP_MAINTENANCE === "1" && role !== "admin") return isApi ? NextResponse.json({ error: "The app is down for maintenance. Please try again later." }, { status: 503 }) : path === "/no-access" ? res : NextResponse.redirect(new URL("/no-access?why=maintenance", req.url));
  if (isLogin) return NextResponse.redirect(new URL(home, req.url));
  // "/start" is the doorway (after signing in, and the home-screen icon): on to the landing page. "/" is the Dashboard, Admin only: everyone else goes to their landing page too.
  if (path === "/start" || (path === "/" && role !== "admin")) return NextResponse.redirect(new URL(home, req.url));
  if (!canAccessWith(role, path, req.method, matrix)) return isApi ? NextResponse.json({ error: "Not allowed" }, { status: 403 }) : NextResponse.redirect(new URL(role === "none" ? "/no-access?why=norole" : `/no-access?why=denied&from=${encodeURIComponent(path)}`, req.url));
  return res;
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|branding/|icons/|sw.js|manifest.webmanifest|robots.txt|favicon.ico|apple-touch-icon.png).*)"] };
