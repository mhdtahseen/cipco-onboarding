import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Get } from "@/lib/r2";
import { typeOf } from "@/lib/fileServe";
import { GEMINI_MODEL, GEMINI_PRICE } from "@/lib/billRead";
import { ID_PROMPT, ID_SCHEMA, ifscValid, ifscVariants, tidyIds } from "@/lib/idRead";

export const maxDuration = 60;
const MAX_TOTAL = 15 * 1024 * 1024, MAX_FILES = 8;
const say = (msg: string, status: number) => NextResponse.json({ error: msg }, { status });

// Reads a person's Aadhaar, PAN, bank proof and ESIC e-Pehchan card with Gemini in one call (employee page → "Fill in from documents"), and says which file is which.
// Takes new photos / PDFs (files) and documents already on the person's record (stored = aadhaar, pan, bank, esic_card: the database rules decide who may read them).
// Nothing is saved here: the page shows what was read next to the record for the person to check. Logged in ai_calls; ai_call_start_ids enforces who and the daily cap.
export async function POST(req: NextRequest) {
  const key = process.env.GEMINI_CIPCO_KEY; if (!key) return say("Reading with Gemini is not set up on the server (GEMINI_CIPCO_KEY).", 503);
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser(); if (!u.user) return say("Unauthorized", 401);
  const form = await req.formData(); const employeeId = String(form.get("employeeId") || "");
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) return say("Bad request", 400);

  const parts: { mime: string; bytes: Uint8Array; source: string }[] = [];
  for (const f of form.getAll("files")) {
    if (!(f instanceof File)) continue;
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) && f.type !== "application/pdf") return say(`${f.name}: send photos (JPG, PNG, WebP, HEIC) or PDFs.`, 415);
    parts.push({ mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()), source: `new:${f.name}` });
  }
  const stored = form.getAll("stored").map(String).filter((t) => ["aadhaar", "pan", "bank", "esic_card"].includes(t));
  if (stored.length) {
    const { data } = await sb.from("employee_documents").select("doc_type, file_path").eq("employee_id", employeeId).in("doc_type", stored);
    for (const d of (data ?? []) as { doc_type: string; file_path: string | null }[]) {
      if (!d.file_path || d.file_path.includes("..")) continue;
      const bytes = await r2Get(d.file_path); if (!bytes) return say(`The stored ${d.doc_type} file could not be opened.`, 404);
      const mime = typeOf(d.file_path); if (mime !== "application/pdf" && !/^image\//.test(mime)) continue;
      parts.push({ mime, bytes, source: `stored:${d.doc_type}` });
    }
  }
  if (!parts.length) return say("Add the photos of the Aadhaar, PAN or bank proof first.", 400);
  if (parts.length > MAX_FILES) return say(`At most ${MAX_FILES} files at a time.`, 413);
  if (parts.reduce((s, p) => s + p.bytes.byteLength, 0) > MAX_TOTAL) return say("The files are larger than 15 MB together. Send smaller photos.", 413);

  const start = await sb.rpc("ai_call_start_ids", { p_employee: employeeId, p_model: GEMINI_MODEL, p_file_type: [...new Set(parts.map((p) => p.mime))].join(",") });
  if (start.error) return say(/ai_call_start_ids|schema cache/i.test(start.error.message) ? "Reading documents needs the 2026-12-read-ids.sql migration." : start.error.message, 429);
  const callId = start.data as string;
  const finish = (status: "ok" | "error" | "busy", x: { input?: number; output?: number; thinking?: number; usd?: number; ms?: number } = {}, error = "") =>
    sb.rpc("ai_call_finish", { p_id: callId, p_status: status, p_in: x.input ?? 0, p_out: x.output ?? 0, p_think: x.thinking ?? 0, p_usd: x.usd ?? 0, p_ms: x.ms ?? null, p_error: error });

  const t0 = Date.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" }, signal: AbortSignal.timeout(55_000),
      body: JSON.stringify({ contents: [{ parts: [...parts.flatMap((p, i) => [{ text: `File ${i}:` }, { inline_data: { mime_type: p.mime, data: Buffer.from(p.bytes).toString("base64") } }]), { text: ID_PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: ID_SCHEMA, temperature: 0 } }),
    });
    const ms = Date.now() - t0;
    if (!r.ok) {
      const body = await r.text(); const busy = r.status === 429 || r.status === 503;
      await finish(busy ? "busy" : "error", { ms }, `${r.status} ${body.slice(0, 300)}`);
      return say(busy ? "Gemini's free limit is reached for now. Try again in a minute, or fill in the details by hand." : `Gemini could not read them (${r.status}). Fill in the details by hand.`, busy ? 429 : 502);
    }
    const j = await r.json(); const um = j.usageMetadata ?? {};
    const input = um.promptTokenCount ?? 0, output = um.candidatesTokenCount ?? 0, thinking = um.thoughtsTokenCount ?? 0;
    const usd = (input * GEMINI_PRICE.input + (output + thinking) * GEMINI_PRICE.output) / 1e6;
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    let raw: unknown; try { raw = JSON.parse(text); } catch { await finish("error", { input, output, thinking, usd, ms }, "not JSON: " + text.slice(0, 200)); return say("Gemini's answer could not be read. Try again, or fill in the details by hand.", 502); }
    await finish("ok", { input, output, thinking, usd, ms });
    const read = tidyIds(raw);
    // the bank and branch from the public IFSC list (only the IFSC is sent): also tells whether the IFSC was misread
    // not found as read: try the close spellings (O / 0, I / 1 in the branch part) and take the one that exists, if only one does
    if (ifscValid(read.bank.ifsc)) {
      try {
        const look = async (c: string) => { const q = await fetch(`https://ifsc.razorpay.com/${c}`, { signal: AbortSignal.timeout(5000) }); if (q.ok) { const b = await q.json(); return { bank: String(b.BANK ?? ""), branch: String(b.BRANCH ?? ""), city: String(b.CITY ?? "") }; } return q.status === 404 ? null : undefined; };
        const first = await look(read.bank.ifsc);
        if (first !== null) read.ifsc = first;
        else {
          const tries = ifscVariants(read.bank.ifsc); const found: [string, { bank: string; branch: string; city: string }][] = [];
          for (let i = 0; i < tries.length; i += 6) (await Promise.all(tries.slice(i, i + 6).map(async (c) => [c, await look(c)] as const))).forEach(([c, v]) => { if (v) found.push([c, v]); });
          if (found.length === 1) { read.ifscFrom = read.bank.ifsc; read.bank.ifsc = found[0][0]; read.ifsc = found[0][1]; } else read.ifsc = null;
        }
      } catch { /* the list could not be reached: the format check stands */ }
    }
    return NextResponse.json({ read, sources: parts.map((p) => p.source), usage: { input, output, thinking, total: input + output + thinking, usd, ms } });
  } catch (e: any) {
    await finish("error", { ms: Date.now() - t0 }, String(e?.message ?? e));
    return say(e?.name === "TimeoutError" ? "Gemini took too long. Try again with fewer files, or fill in the details by hand." : "Could not reach Gemini. Fill in the details by hand.", 504);
  }
}
