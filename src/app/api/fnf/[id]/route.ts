import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Get } from "@/lib/r2";
import { buildFnfPdf } from "@/lib/pdf/fnf";
import type { LetterRow } from "@/lib/types";

export const runtime = "nodejs";

// A paid full and final settlement as one PDF: the letter, the proof of payment and the signed acknowledgement. Admin only (2026-12-fnf-payment.sql).
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await ctx.params; if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Bad request", { status: 400 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Not allowed", { status: 403 });
  const { data: s } = await sb.from("exit_settlements").select("*").eq("id", id).maybeSingle(); if (!s) return new NextResponse("Not found", { status: 404 });
  const { data: l } = s.letter_id ? await sb.from("letters").select("*").eq("id", s.letter_id).maybeSingle() : { data: null }; if (!l) return new NextResponse("The settlement letter is missing.", { status: 404 });
  const name = String((l as LetterRow).vars?.full_name || "employee");
  const pdf = await buildFnfPdf(l as LetterRow, name, s, (p) => r2Get(p).catch(() => null), req.nextUrl.searchParams.get("seal") !== "0");
  const file = `Full and Final Settlement (paid) - ${name.replace(/[^\w ]/g, "").trim()}.pdf`;
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `${req.nextUrl.searchParams.get("download") ? "attachment" : "inline"}; filename="${file}"`, "cache-control": "private, no-store" } });
}
