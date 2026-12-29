import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { ensurePack, gather, statusOf } from "@/lib/complianceServer";

export const runtime = "nodejs";

/** A bill's compliance pack: its months, each item's state, the files added. Made with the default months the first time. Admin only (it reads payroll). */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const { id } = await ctx.params; if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return NextResponse.json({ error: "Only an Admin can see the compliance pack (it uses payroll)." }, { status: 403 });
  const { invoice, pack, error } = await ensurePack(sb, id);
  if (error) return NextResponse.json({ error }, { status: 500 });
  if (!invoice || !pack) return NextResponse.json({ none: true });
  try {
    const d = await gather(sb, invoice, pack); const states = await statusOf(sb, d);
    return NextResponse.json({
      pack: d.pack, months: d.months, states, files: d.files, pfRegistered: d.pfRegistered, people: d.people.length, leavers: d.leavers.length,
      runs: d.runs, projectId: d.project.id, statutory: d.statutory.filter((s) => s.kind === "pt" || s.kind === "pf" || s.kind === "esi").map((s) => ({ kind: s.kind, pay_month: s.pay_month, challan_no: s.challan_no, files: s.files.map((f) => ({ kind: f.kind, path: f.path })) })),
    });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
