import type { SupabaseClient } from "@supabase/supabase-js";
import { r2Get } from "./r2";
import { typeOf } from "./fileServe";
import { GEMINI_MODEL, GEMINI_PRICE } from "./billRead";
import { esicValid, nameMatch } from "./idRead";

// Server only. Reading the ESIC Insurance Number from a person's uploaded e-Pehchan card (Documents → "ESIC e-Pehchan card") and saving it on their record
// without anyone having to review it, because it is only saved when it is safe to:
//   · the person has no ESIC number yet (one already there is never replaced)
//   · the number read has 10 digits
//   · the name on the card matches the record (the same, or written a little differently), and the date of birth, when both show one, is the same
//   · no other employee already has that number
// Anything else is left for a person to look at ("Fill in from documents" shows it). Runs when a card is uploaded, and once for all cards already uploaded.
// Each reading is logged in ai_calls (feature esic_read) and counts against the daily cap in ai_settings, like the other readings.

export type EsicOutcome = { employee_id: string; name: string; status: "saved" | "needs_check" | "skipped" | "error"; number?: string; reason: string };

const PROMPT = `This file is an Indian worker's ESIC e-Pehchan card (or ESIC insurance card / temporary identity certificate), sent as a photo or PDF.
Copy exactly as printed; never guess. Leave a field empty ("") if it is not shown or not readable.
- name: the insured person's name; father_name: father's or husband's name; dob: date of birth as YYYY-MM-DD;
- number: the Insurance Number (IP number, 10 digits, digits only: not the employer code, not the dispensary code, not a phone number);
- is_esic: true only if this really is an ESIC card or certificate.`;
const S = { type: "STRING" };
const SCHEMA = { type: "OBJECT", properties: { is_esic: { type: "BOOLEAN" }, name: S, father_name: S, dob: S, number: S }, required: ["is_esic", "name", "number"] };
const iso = (s: string) => { if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };

export async function readEsicFor(db: SupabaseClient, employeeId: string, userId: string | null): Promise<EsicOutcome> {
  const { data: e } = await db.from("employees").select("id, full_name, dob, esic_no").eq("id", employeeId).maybeSingle();
  if (!e) return { employee_id: employeeId, name: "?", status: "error", reason: "Employee not found." };
  const out = (status: EsicOutcome["status"], reason: string, number?: string): EsicOutcome => ({ employee_id: e.id, name: e.full_name, status, reason, number });
  if (String(e.esic_no ?? "").trim()) return out("skipped", "Already has an ESIC number.");
  const { data: d } = await db.from("employee_documents").select("file_path").eq("employee_id", employeeId).eq("doc_type", "esic_card").maybeSingle();
  const path = (d as { file_path: string | null } | null)?.file_path; if (!path || path.includes("..")) return out("skipped", "No e-Pehchan card uploaded.");
  const key = process.env.GEMINI_CIPCO_KEY; if (!key) return out("error", "Reading with Gemini is not set up on the server (GEMINI_CIPCO_KEY).");

  // the daily cap, as for the other readings
  const { data: st } = await db.from("ai_settings").select("enabled, daily_cap").eq("id", 1).maybeSingle();
  if (!st?.enabled) return out("error", "Reading with Gemini is switched off (Settings).");
  const since = new Date(new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10) + "T00:00:00+05:30").toISOString();
  const { count } = await db.from("ai_calls").select("id", { count: "exact", head: true }).neq("status", "busy").gte("created_at", since);
  if ((count ?? 0) >= Number(st.daily_cap)) return out("error", `Today's limit of ${st.daily_cap} Gemini readings is used up.`);

  const bytes = await r2Get(path); if (!bytes) return out("error", "The uploaded card could not be opened.");
  const mime = typeOf(path); if (mime !== "application/pdf" && !/^image\//.test(mime)) return out("error", "The uploaded card is not a photo or PDF.");
  const { data: call } = await db.from("ai_calls").insert({ feature: "esic_read", employee_id: employeeId, user_id: userId, model: GEMINI_MODEL, status: "running", file_type: mime }).select("id").single();
  const finish = (status: "ok" | "error" | "busy", x: { input?: number; output?: number; thinking?: number; usd?: number; ms?: number } = {}, error = "") =>
    call?.id ? db.from("ai_calls").update({ status, input_tokens: x.input ?? 0, output_tokens: x.output ?? 0, thinking_tokens: x.thinking ?? 0, total_tokens: (x.input ?? 0) + (x.output ?? 0) + (x.thinking ?? 0), usd: x.usd ?? 0, ms: x.ms ?? null, error }).eq("id", call.id) : Promise.resolve();

  const t0 = Date.now();
  let raw: { is_esic?: boolean; name?: string; dob?: string; number?: string };
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" }, signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: mime, data: Buffer.from(bytes).toString("base64") } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0 } }),
    });
    const ms = Date.now() - t0;
    if (!r.ok) { const busy = r.status === 429 || r.status === 503; await finish(busy ? "busy" : "error", { ms }, `${r.status} ${(await r.text()).slice(0, 300)}`); return out("error", busy ? "Gemini is busy; try again in a minute." : `Gemini could not read it (${r.status}).`); }
    const j = await r.json(); const um = j.usageMetadata ?? {}; const input = um.promptTokenCount ?? 0, output = um.candidatesTokenCount ?? 0, thinking = um.thoughtsTokenCount ?? 0;
    const usd = (input * GEMINI_PRICE.input + (output + thinking) * GEMINI_PRICE.output) / 1e6;
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    try { raw = JSON.parse(text); } catch { await finish("error", { input, output, thinking, usd, ms }, "not JSON"); return out("error", "Gemini's answer could not be read."); }
    await finish("ok", { input, output, thinking, usd, ms });
  } catch (x) { await finish("error", { ms: Date.now() - t0 }, String((x as Error).message).slice(0, 300)); return out("error", "Gemini did not answer in time."); }

  const number = String(raw.number ?? "").replace(/\D/g, ""); const name = String(raw.name ?? "").replace(/\s+/g, " ").trim(); const dob = iso(String(raw.dob ?? "").trim());
  if (raw.is_esic === false) return out("needs_check", "The uploaded file does not look like an ESIC card.");
  if (!number) return out("needs_check", "No Insurance Number could be read from the card.");
  if (!esicValid(number)) return out("needs_check", `Read ${number}, which is not 10 digits.`, number);
  const nm = nameMatch(name, e.full_name);
  if (nm === "different" || nm === "") return out("needs_check", `The name on the card ("${name || "not readable"}") does not match the record.`, number);
  if (dob && e.dob && dob !== e.dob) return out("needs_check", `The date of birth on the card (${dob}) differs from the record (${e.dob}).`, number);
  const { data: other } = await db.from("employees").select("full_name").eq("esic_no", number).neq("id", employeeId).limit(1);
  if (other?.length) return out("needs_check", `${number} is already on ${(other[0] as { full_name: string }).full_name}.`, number);
  const { error } = await db.from("employees").update({ esic_no: number, updated_at: new Date().toISOString() }).eq("id", employeeId).or("esic_no.is.null,esic_no.eq.");   // never over one typed in meanwhile
  if (error) return out("error", error.message, number);
  return out("saved", nm === "same" ? "Read from the e-Pehchan card." : `Read from the e-Pehchan card (name written "${name}").`, number);
}
