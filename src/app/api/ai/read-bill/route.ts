import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Get } from "@/lib/r2";
import { typeOf } from "@/lib/fileServe";
import { BILL_PROMPT, BILL_SCHEMA, GEMINI_MODEL, GEMINI_PRICE, tidy } from "@/lib/billRead";

export const maxDuration = 60;
const MAX = 5 * 1024 * 1024;

const say = (msg: string, status: number) => NextResponse.json({ error: msg }, { status });

// Reads a bill's photo or PDF with Gemini and returns its details for the bill entry form, which the person checks before saving. Takes a new photo (file),
// or the photo already on a bill (bill id: the database rules decide who may read it). Logged in ai_calls; ai_call_start enforces the daily cap.
export async function POST(req: NextRequest) {
  const key = process.env.GEMINI_CIPCO_KEY; if (!key) return say("Reading bills is not set up on the server (GEMINI_CIPCO_KEY).", 503);
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser(); if (!u.user) return say("Unauthorized", 401);
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return say("Only an Admin can read bills with Gemini.", 403);
  const form = await req.formData();
  const file = form.get("file"); const projectId = String(form.get("projectId") || ""); const billId = String(form.get("bill") || "");
  if (!/^[0-9a-f-]{36}$/i.test(projectId) || (billId && !/^[0-9a-f-]{36}$/i.test(billId))) return say("Bad request", 400);

  let bytes: Uint8Array | null = null; let type = "";
  if (file instanceof File) {
    type = file.type; if (!/^image\//.test(type) && type !== "application/pdf") return say("Send a photo or a PDF of the bill.", 415);
    if (file.size > MAX) return say("The bill is larger than 5 MB.", 413);
    bytes = new Uint8Array(await file.arrayBuffer());
  } else if (billId) {
    const { data } = await sb.from("inventory_bills").select("project_id, bill_path").eq("id", billId).maybeSingle();
    const path = data?.bill_path || "";
    if (!data || data.project_id !== projectId || !path.startsWith(`inv-${projectId}/`) || path.includes("..")) return say("This bill has no photo to read.", 404);
    type = typeOf(path); bytes = await r2Get(path); if (!bytes) return say("The bill's photo could not be opened.", 404);
    if (bytes.byteLength > 15 * 1024 * 1024) return say("The bill's file is too large to read.", 413);
  } else return say("Attach the photo of the bill first.", 400);
  if (type === "image/gif" || type === "application/octet-stream") return say("Send a photo (JPG, PNG, WebP, HEIC) or a PDF of the bill.", 415);

  const start = await sb.rpc("ai_call_start", { p_feature: "bill_read", p_project: projectId, p_bill: billId || null, p_model: GEMINI_MODEL, p_file_type: type });
  if (start.error) return say(/ai_call_start|schema cache/i.test(start.error.message) ? "Reading bills needs the 2026-12-gemini-bills.sql migration." : start.error.message, 429);
  const callId = start.data as string;
  const finish = (status: "ok" | "error" | "busy", u: { input?: number; output?: number; thinking?: number; usd?: number; ms?: number } = {}, error = "") =>
    sb.rpc("ai_call_finish", { p_id: callId, p_status: status, p_in: u.input ?? 0, p_out: u.output ?? 0, p_think: u.thinking ?? 0, p_usd: u.usd ?? 0, p_ms: u.ms ?? null, p_error: error });

  const t0 = Date.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" }, signal: AbortSignal.timeout(50_000),
      body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: type, data: Buffer.from(bytes).toString("base64") } }, { text: BILL_PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: BILL_SCHEMA, temperature: 0 } }),
    });
    const ms = Date.now() - t0;
    if (!r.ok) {
      const body = await r.text(); const busy = r.status === 429 || r.status === 503;
      await finish(busy ? "busy" : "error", { ms }, `${r.status} ${body.slice(0, 300)}`);
      return say(busy ? "Gemini's free limit is reached for now. Try again in a minute, or enter the bill by hand." : `Gemini could not read it (${r.status}). Enter the bill by hand.`, busy ? 429 : 502);
    }
    const j = await r.json(); const um = j.usageMetadata ?? {};
    const input = um.promptTokenCount ?? 0, output = um.candidatesTokenCount ?? 0, thinking = um.thoughtsTokenCount ?? 0;
    const usd = (input * GEMINI_PRICE.input + (output + thinking) * GEMINI_PRICE.output) / 1e6;
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    let parsed: unknown; try { parsed = JSON.parse(text); } catch { await finish("error", { input, output, thinking, usd, ms }, "not JSON: " + text.slice(0, 200)); return say("Gemini's answer could not be read. Enter the bill by hand.", 502); }
    await finish("ok", { input, output, thinking, usd, ms });
    return NextResponse.json({ bill: tidy(parsed), usage: { input, output, thinking, total: input + output + thinking, usd, ms } });
  } catch (e: any) {
    await finish("error", { ms: Date.now() - t0 }, String(e?.message ?? e));
    return say(e?.name === "TimeoutError" ? "Gemini took too long. Try again, or enter the bill by hand." : "Could not reach Gemini. Enter the bill by hand.", 504);
  }
}
