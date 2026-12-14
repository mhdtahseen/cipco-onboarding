import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { buildPcc } from "@/lib/pccBuild";
import { COMPANY } from "@/lib/company";
import { applyCompany } from "@/lib/companyServer";
import type { Employee } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A police verification form shared by link (2026-12-form-shares.sql). No login: the random secret in the address is the proof. It works for 1 hour
// from when it was made, until the office ends it (Terminate on the Forms tab). Both are checked on every open, including each View / Download.
// The PDF is filled when it is opened, from the employee's current details.
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const head = { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow, noarchive" };
  const gone = (m: string, s: number) => new NextResponse(m, { status: s, headers: { ...head, "content-type": "text/plain; charset=utf-8" } });
  if (!/^[0-9a-f]{64}$/.test(token)) return gone("This link is not valid.", 404);
  const sb = adminClient();
  const { data: s } = await sb.from("form_shares").select("*").eq("token", token).maybeSingle();
  if (!s) return gone("This link is not valid.", 404);
  if (s.revoked_at) return gone("This link has been ended by the office. Please ask them for a new one.", 410);
  if (Date.parse(s.expires_at) <= Date.now()) return gone("This link has expired. Please ask the office for a new one.", 410);
  const { data: e } = await sb.from("employees").select("*").eq("id", s.employee_id).maybeSingle(); if (!e) return gone("Not found", 404);
  const emp = e as Employee;

  const mode = req.nextUrl.searchParams.get("file");
  if (mode === "download" || mode === "view") {
    const bytes = await buildPcc(sb, emp, s.project_id, s.with_pan);
    const file = `Police-Verification-Form - ${emp.full_name}.pdf`;
    return new NextResponse(Buffer.from(bytes), { headers: { ...head, "content-type": "application/pdf", "content-disposition": `${mode === "download" ? "attachment" : "inline"}; filename="${encodeURIComponent(file)}"` } });
  }
  await sb.from("form_shares").update({ opens: (s.opens ?? 0) + 1, last_opened_at: new Date().toISOString() }).eq("id", s.id);
  await applyCompany();   // the company name and email saved on the Company page
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const until = new Date(s.expires_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Police verification form | ${esc(COMPANY.name)}</title>
<style>:root{--bg:#f6f7fb;--card:#fff;--ink:#1b2233;--mute:#4a5470;--line:#e3e6ee;--brand:#1e4fa3}@media(prefers-color-scheme:dark){:root{--bg:#0e1420;--card:#171e2d;--ink:#e8ecf5;--mute:#9aa6c0;--line:#2a3347;--brand:#5b8ee6}.logo{filter:brightness(0) invert(1)}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
.c{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:28px 24px;text-align:center}.logo{height:40px;width:auto;margin:0 auto 18px;display:block}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 6px;color:var(--mute);font-size:14px}.b{display:block;width:100%;padding:14px;border-radius:12px;font-size:16px;font-weight:600;text-decoration:none;margin-top:12px}.p{background:var(--brand);color:#fff}.s{border:1px solid var(--line);color:var(--ink)}.f{margin-top:18px;font-size:12px}</style></head>
<body><main class="c"><img class="logo" src="/branding/logo-sm.png" alt="${esc(COMPANY.name)}"><h1>Police verification form</h1><p>${esc(emp.full_name)}</p>
<a class="b p" href="?file=download">Download PDF</a><a class="b s" href="?file=view">View in browser</a>
<p class="f">This link works until ${esc(until)} (India time). For any query, please contact ${esc(COMPANY.supportEmail)}.</p></main></body></html>`;
  return new NextResponse(html, { headers: { ...head, "content-type": "text/html; charset=utf-8" } });
}
