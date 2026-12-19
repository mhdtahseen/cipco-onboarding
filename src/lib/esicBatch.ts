import type { SupabaseClient } from "@supabase/supabase-js";
import { readEsicFor, type EsicOutcome } from "./esicRead";

/** The people with an e-Pehchan card uploaded and no ESIC number yet (not rejected), read a few at a time so one call stays inside the server's time limit. */
export async function readEsicBatch(db: SupabaseClient, userId: string | null, limit = 6): Promise<{ results: EsicOutcome[]; remaining: number }> {
  const { data: docs } = await db.from("employee_documents").select("employee_id, file_path").eq("doc_type", "esic_card").not("file_path", "is", null);
  const ids = [...new Set(((docs || []) as { employee_id: string }[]).map((d) => d.employee_id))];
  if (!ids.length) return { results: [], remaining: 0 };
  const { data: emps } = await db.from("employees").select("id, esic_no, outcome").in("id", ids);
  // skip the ones a reading already flagged today (needs_check / error), so repeated calls move on instead of reading them again
  const since = new Date(new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10) + "T00:00:00+05:30").toISOString();
  const { data: tried } = await db.from("ai_calls").select("employee_id").eq("feature", "esic_read").gte("created_at", since);
  const triedSet = new Set(((tried || []) as { employee_id: string }[]).map((t) => t.employee_id));
  const todo = ((emps || []) as { id: string; esic_no: string | null; outcome: string }[]).filter((e) => !String(e.esic_no ?? "").trim() && e.outcome !== "rejected" && !triedSet.has(e.id)).map((e) => e.id);
  const results: EsicOutcome[] = [];
  for (const id of todo.slice(0, limit)) { results.push(await readEsicFor(db, id, userId)); await new Promise((r) => setTimeout(r, 1500)); }
  return { results, remaining: Math.max(0, todo.length - limit) };
}
