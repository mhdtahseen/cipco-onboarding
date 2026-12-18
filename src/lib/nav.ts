// The ONE list of pages in the app. The sidebar, the phone tab bar, the slide-out menu and the route guard all read it,
// so adding a module (Payroll, Invoices, Inventory…) means adding an entry here and nothing else.
// Pure data + helpers (no React), so the server-side route guard can import it too.
import { apiModuleOf, levelRank, levelIn, openLevel, type Matrix } from "./permissions";
export type NavRole = "admin" | "staff" | "site_engineer" | "supervisor" | "attendance" | "viewer";   // "attendance" = the old name for Supervisor, kept so the app still works before the migration renames it
export type IconName = "chart" | "users" | "user-check" | "user-plus" | "crane" | "calculator" | "book" | "mail" | "quote" | "gear" | "user-cog" | "building" | "truck" | "utensils" | "bed" | "wallet" | "pin" | "wheelbarrow" | "box" | "rupee-down" | "receipt" | "clipboard-list" | "hard-hat" | "wrench" | "key" | "file" | "letter" | "progress";
export type NavItem = {
  href: string;            // where the link goes
  label: string;
  icon: IconName;
  section: string;         // heading in the sidebar (see NAV_SECTIONS for the order)
  roles: NavRole[];        // who sees it AND who may open it (admin may always open everything)
  paths: string[];         // addresses that belong to this item; "/" matches only the home page, others match themselves and anything under them
  adminMenu?: false;       // kept off the Admin's menu (the Admin can still open it): a page for the sites whose Admin side lives elsewhere
  module?: string;         // the permission module this page belongs to (see permissions.ts); pages without one follow `roles`
  bar?: boolean | NavRole[];   // also shown on the phone's bottom bar (the first four that a role can see): true for every role, or only for the listed roles
  siteFrom?: string;       // Site Engineers and Supervisors only from this day (India time, YYYY-MM-DD); before it the page is hidden from them and closed to them
};
const SITE_ROLES = new Set(["site_engineer", "supervisor", "attendance"]);
const istDay = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10);
/** Is this page held back from this role today (siteFrom)? */
export const heldBack = (i: Pick<NavItem, "siteFrom">, role: string | null | undefined) => !!i.siteFrom && SITE_ROLES.has(role ?? "") && istDay() < i.siteFrom;

export const NAV_SECTIONS = ["People", "Operations", "Sales", "Templates", "Admin"] as const;

// Site supplies (gas cylinders and hired equipment) is open to Supervisors and Site Engineers too, with no money shown: gas stock, recording runs and changes, the runs and
// their challans, and equipment start / stop. Set this to false to take it away from them again: the menu, the bottom bar, the page guard and the gas routes all follow it.
const SITE_ROLES_GET_CONSUMABLES = true;
const CONSUMABLES_ROLES: NavRole[] = SITE_ROLES_GET_CONSUMABLES ? ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"] : ["admin", "staff", "viewer"];
const CONSUMABLES_BAR: NavRole[] = SITE_ROLES_GET_CONSUMABLES ? ["site_engineer", "supervisor", "attendance"] : [];

export const NAV: NavItem[] = [
  { href: "/attendance", label: "Attendance", icon: "user-check", section: "People", module: "attendance", roles: ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"], paths: ["/attendance"], bar: true },
  { href: "/joiners", label: "New joiners", icon: "user-plus", adminMenu: false, section: "People", module: "joiners", roles: ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"], paths: ["/joiners"] },
  { href: "/employees", label: "Employees", icon: "users", section: "People", module: "employees", roles: ["admin", "staff", "viewer"], paths: ["/employees"], bar: true },
  { href: "/payroll", label: "Payroll", icon: "wallet", section: "People", module: "payroll", roles: ["admin", "viewer"], paths: ["/payroll"] },
  { href: "/projects", label: "Projects", icon: "crane", section: "Operations", module: "projects", roles: ["admin", "staff", "viewer"], paths: ["/projects"], bar: true },
  { href: "/progress", label: "Progress", icon: "progress", section: "Operations", module: "sites", roles: ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"], paths: ["/progress", "/sites", "/api/progress"], bar: ["viewer", "site_engineer"] },   // daily progress report (2026-12-progress.sql); replaced "Sites today"
  { href: "/transport", label: "Transport", icon: "truck", section: "Operations", module: "transport", roles: ["admin", "viewer"], paths: ["/transport"] },
  { href: "/meals", label: "Meals", icon: "utensils", section: "Operations", module: "meals", roles: ["admin", "viewer"], paths: ["/meals"] },
  { href: "/accommodation", label: "Accommodation", icon: "bed", section: "Operations", module: "accommodation", roles: ["admin", "viewer"], paths: ["/accommodation"] },
  { href: "/letters", label: "Letters", icon: "letter", section: "Operations", module: "letters", roles: ["admin", "staff", "viewer"], paths: ["/letters", "/api/official-letters"] },
  { href: "/site-supplies", label: "Site supplies", icon: "wheelbarrow", section: "Operations", module: "site_supplies", roles: CONSUMABLES_ROLES, paths: ["/site-supplies", "/gas", "/equipment", "/api/gas", "/api/machines"], bar: CONSUMABLES_BAR },
  { href: "/inventory", label: "Purchases", icon: "box", section: "Operations", module: "inventory", roles: ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"], paths: ["/inventory", "/api/inventory"], bar: ["site_engineer", "supervisor", "attendance"] },
  // PPE register (2026-12-ppe.sql). Site Engineers and Supervisors get it from Monday 21 Dec 2026 (decided 2026-12-18); until then only Admin, Operations, Viewer.
  { href: "/ppe", label: "PPE", icon: "hard-hat", section: "Operations", module: "ppe", roles: ["admin", "staff", "site_engineer", "supervisor", "attendance", "viewer"], paths: ["/ppe"], siteFrom: "2026-12-21" },
  { href: "/tools", label: "Inventory", icon: "wrench", section: "Operations", module: "tools", roles: ["admin", "staff", "viewer"], paths: ["/tools", "/api/tools"] },
  { href: "/expenses", label: "Expenses", icon: "rupee-down", section: "Operations", module: "expenses", roles: ["admin", "staff", "viewer"], paths: ["/expenses", "/payments-due"] },
  { href: "/quotations", label: "Quotations", icon: "calculator", section: "Sales", module: "quotations", roles: ["admin", "staff", "viewer"], paths: ["/quotations"], bar: true },
  { href: "/invoices", label: "Invoices", icon: "receipt", section: "Sales", module: "invoices", roles: ["admin", "viewer"], paths: ["/invoices"] },
  { href: "/work-orders", label: "Work orders", icon: "clipboard-list", section: "Sales", module: "work_orders", roles: ["admin", "viewer"], paths: ["/work-orders"] },
  { href: "/clients", label: "Clients", icon: "building", section: "Sales", module: "clients", roles: ["admin", "staff", "viewer"], paths: ["/clients"] },
  { href: "/clauses", label: "Clause library", icon: "book", section: "Templates", module: "clauses", roles: ["admin", "staff", "viewer"], paths: ["/clauses"] },
  { href: "/mail-templates", label: "Mail templates", icon: "mail", section: "Templates", module: "mail_templates", roles: ["admin", "staff", "viewer"], paths: ["/mail-templates"] },
  { href: "/quote-library", label: "Quotation wording", icon: "quote", section: "Templates", module: "quote_library", roles: ["admin", "staff", "viewer"], paths: ["/quote-library"] },
  { href: "/settings", label: "Settings", icon: "gear", section: "Admin", module: "settings", roles: ["admin", "staff", "viewer"], paths: ["/settings"] },
  { href: "/pdf", label: "PDF & scan", icon: "file", section: "Admin", roles: ["admin"], paths: ["/pdf"] },   // Admin only for now: merge, split, sign, ID card on one page… all on the device
  { href: "/locations", label: "Locations", icon: "pin", section: "Admin", module: "locations", roles: ["admin", "viewer"], paths: ["/locations"] },
  { href: "/", label: "Dashboard", icon: "chart", section: "Admin", roles: ["admin"], paths: ["/"] },   // Admin only: everyone else is sent from "/" to their landing page (middleware)
  { href: "/users", label: "Users", icon: "user-cog", section: "Admin", roles: ["admin"], paths: ["/users"] },
  { href: "/permissions", label: "Permissions", icon: "key", section: "Admin", roles: ["admin"], paths: ["/permissions"] },
  // Coming: People → Payroll · Sales → Invoices, Clients · Operations → Stock, Suppliers  (see to-do.md)
];

const matches = (path: string, p: string) => (p === "/" ? path === "/" : path === p || path.startsWith(p + "/"));
export const itemFor = (path: string) => NAV.find((i) => i.paths.some((p) => matches(path, p)));
/** The menu for a role under the permission matrix (null = the built-in defaults): a page shows when the role can open its module; pages with no module follow `roles`. */
export const visibleItemsWith = (role: string | null | undefined, m: Matrix | null) => NAV.filter((i) => !!role && !heldBack(i, role) && (role === "admin" ? i.adminMenu !== false : (i.module ? levelRank(openLevel(role, m, i.module)) > 0 : i.roles.includes(role as NavRole))));
export const visibleItems = (role: string | null | undefined) => NAV.filter((i) => !!role && !heldBack(i, role) && i.roles.includes(role as NavRole));
/** When this login session began, in ms: the latest sign-in time recorded in the token ("amr"), which stays the same when the token is quietly renewed,
 *  else the token's own issue time. null when the token says neither. Used to sign out everyone who signed in before a chosen moment. */
export function signedInAtMs(claims: unknown): number | null {
  const c = claims as { amr?: { timestamp?: unknown }[]; iat?: unknown } | null | undefined;
  const stamps = (Array.isArray(c?.amr) ? c!.amr! : []).map((a) => a?.timestamp).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const s = stamps.length ? Math.max(...stamps) : typeof c?.iat === "number" ? c.iat : null;
  return s === null ? null : s * 1000;
}

/** The role carried in a verified login token (the "app_role" claim added by the database hook), or null when the token has none:
 *  the hook is not switched on yet, or this is a token issued before it was. Anything that is not a non-empty string is ignored. */
export function roleFromClaims(claims: unknown): string | null {
  const v = (claims as { app_role?: unknown } | null | undefined)?.app_role;
  return typeof v === "string" && v.length > 0 ? v : null;
}

// Where each role lands after signing in, from the plain address and from the home-screen icon. Change a role's page here.
// If a role cannot open its landing page (the Permissions page took it away), it lands on the first page of its menu instead (landingFor).
export const LANDING: Record<string, string> = {
  admin: "/attendance", staff: "/attendance", supervisor: "/attendance", attendance: "/attendance", site_engineer: "/attendance", viewer: "/attendance",
};
export const homeFor = (role: string) => (role === "none" ? "/no-access" : LANDING[role] ?? "/attendance");
/** The landing page for this role under the permission matrix: its own (LANDING), else the first menu page it can open, else the no-access page. */
export function landingFor(role: string, m: Matrix | null): string {
  if (role === "none") return "/no-access";
  const home = homeFor(role); if (canAccessWith(role, home, "GET", m)) return home;
  return visibleItemsWith(role, m)[0]?.href ?? "/no-access";
}

/** May this role open this address? Used by the route guard (middleware). Addresses that are not menu pages (data routes) are for staff and admin only. */
// The Company page (profile menu → Company) and its routes are Admin only, whatever the permission matrix says. The letterhead details (/api/company/info)
// are read by every signed-in screen that prints them. Admin is let through before this is asked; null = not a company path.
function companyRule(path: string, role: string): boolean | null {
  if (path === "/api/company/info") return true;
  if (path === "/api/time") return role === "staff";   // the server clock in the profile menu: Admin and Operations only
  if (path === "/company" || path.startsWith("/company/") || path.startsWith("/api/company/") || path === "/api/company") return false;
  if (path === "/api/dashboard") return false;   // the Dashboard (the plain address) is Admin only too
  return null;
}
export function canAccess(role: string, path: string, method = "GET"): boolean {
  if (role === "admin") return true;
  if (path === "/no-access") return true;
  if (role === "none") return false;
  if (path === "/api/usage/beat" || path === "/api/usage/event") return true;   // the app's own activity signal, sent by everyone signed in (2026-11-usage-activity.sql)
  if (path === "/notifications" || path === "/api/notifications/test") return true;   // everyone's own updates (2026-12-notifications.sql)
  const co = companyRule(path, role); if (co !== null) return co;
  const item = itemFor(path);
  if (item && heldBack(item, role)) return false;
  // a Viewer reads only: the menu pages above, and data routes (documents, PDFs, exports) when they are asked for with GET. Every route that saves or sends something is POST and is refused.
  if (role === "viewer" && !item) return method === "GET" || method === "HEAD";
  return item ? item.roles.includes(role as NavRole) : role === "staff";
}

/** The same question as canAccess, under the permission matrix (null = the built-in defaults). A page opens when the role can open its module (or the tab a data route belongs to);
 *  anything that saves or sends needs Create or more. Pages with no module (Users, Permissions) are Admin only; unknown data routes keep the old rules. */
export function canAccessWith(role: string, path: string, method: string, m: Matrix | null): boolean {
  if (role === "admin" || path === "/no-access") return true;
  if (role === "none") return false;
  if (path === "/api/usage/beat" || path === "/api/usage/event") return true;   // the app's own activity signal, sent by everyone signed in
  if (path === "/notifications" || path === "/api/notifications/test") return true;   // everyone's own updates (2026-12-notifications.sql)
  const co = companyRule(path, role); if (co !== null) return co;
  const write = !(method === "GET" || method === "HEAD");
  const item = itemFor(path);
  if (item && heldBack(item, role)) return false;
  if (item?.module) return levelRank(openLevel(role, m, item.module)) >= (write ? 2 : 1);
  if (item) return item.roles.includes(role as NavRole);
  const api = apiModuleOf(path);
  if (api) { const have = api[2] ? levelIn(role, m, api[1], api[2]) : openLevel(role, m, api[1]); return levelRank(have) >= (write && !api[3] ? 2 : 1); }
  return canAccess(role, path, method);
}
