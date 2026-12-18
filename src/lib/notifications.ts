// Notifications (2026-12-notifications.sql): the categories a person sees and can switch, shared by the bell, the Notifications page and the server.
export type NotifCategory = "people" | "progress" | "attendance" | "payroll" | "purchases" | "site_supplies" | "transport" | "expenses" | "invoices" | "company";
export const NOTIF_CATEGORIES: { key: NotifCategory; label: string; about: string; icon: string }[] = [
  { key: "people", label: "People", about: "New joiners filling in their form, approvals, people joining your site, exits and F&F", icon: "users" },
  { key: "progress", label: "Progress", about: "The daily progress report: due by 7:00 pm, late, ready to review, sent back", icon: "check" },
  { key: "attendance", label: "Attendance", about: "Days to fill, catch-ups for new people, a day opened for you to edit", icon: "check" },
  { key: "payroll", label: "Payroll", about: "A month's payroll approved, advances given", icon: "wallet" },
  { key: "purchases", label: "Purchases", about: "Bills to review, sent back or approved, and the JSL portal", icon: "cart" },
  { key: "site_supplies", label: "Site supplies", about: "Gas orders to approve, approved or rejected, gas running low, hired machines started without documents and machine or operator documents expiring", icon: "box" },
  { key: "transport", label: "Transport", about: "Errands asked for by the transport vendor", icon: "truck" },
  { key: "expenses", label: "Expenses", about: "Travel (Mobilisation) a person paid for and is to be reimbursed", icon: "receipt" },
  { key: "invoices", label: "Invoices", about: "Bills issued without their compliance pack", icon: "file" },
  { key: "company", label: "Company", about: "Company documents about to expire", icon: "building" },
];
export const categoryLabel = (k: string) => NOTIF_CATEGORIES.find((c) => c.key === k)?.label ?? "Update";
export type Notif = { id: string; category: string; title: string; body: string; url: string; project_id: string | null; created_at: string; read_at: string | null; urgent: boolean };

/** The category of a phone notification sent by the server, from the screen it opens (src/lib/push.ts records each one as a notification too). */
export function categoryOfUrl(url: string): NotifCategory {
  const p = url.split("?")[0];
  if (p.startsWith("/progress") || p.startsWith("/sites")) return "progress";
  if (p.startsWith("/attendance")) return "attendance";
  if (p.startsWith("/site-supplies")) return "site_supplies";
  if (p.startsWith("/transport") || p.startsWith("/vendor")) return "transport";
  if (p.startsWith("/inventory")) return "purchases";
  if (p.startsWith("/company")) return "company";
  if (p.startsWith("/payroll")) return "payroll";
  if (p.startsWith("/invoices")) return "invoices";
  if (p.startsWith("/expenses")) return "expenses";
  return "people";
}
/** "5 min ago", "Yesterday, 4:10 pm", "3 Dec" */
export function ago(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime(), s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 6 * 3600) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(iso), today = new Date(now); const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const time = d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
  if (day(d) === day(today)) return `Today, ${time}`; const y = new Date(now - 86400000); if (day(d) === day(y)) return `Yesterday, ${time}`;
  return d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
}
