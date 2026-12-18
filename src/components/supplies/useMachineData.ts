"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { MAX_UPLOAD, prepareUpload } from "@/lib/compress";
import type { Doc, Fill, Hire, Operator, Purchase, Stint, Terms, Unit, Waiver } from "@/lib/machines";

// The hired-machine records of one project (2026-12-machines-*.sql): hires, machines on them, operators, documents, terms, diesel, operator pay.
// Money (terms, operator pay and payments) is loaded only for Operations / Admin / Viewer; the database refuses it to everyone else anyway.
export type OpPay = { stint_id: string; basis: "month" | "day"; amount: number; note: string };
export type OpPayment = { id: string; stint_id: string; project_id: string; paid_on: string; period_from: string | null; period_to: string | null; amount: number; reference: string; proof_path: string | null; note: string; voided_at: string | null };
export type Room = { id: string; name: string; project_id: string };
export type MachineData = { hires: Hire[]; units: Unit[]; stints: Stint[]; operators: Operator[]; docs: Doc[]; waivers: Waiver[]; terms: Terms[]; buys: Purchase[]; fills: Fill[]; pay: OpPay[]; payments: OpPayment[]; rooms: Room[] };
const EMPTY: MachineData = { hires: [], units: [], stints: [], operators: [], docs: [], waivers: [], terms: [], buys: [], fills: [], pay: [], payments: [], rooms: [] };
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const machineFile = (p: string) => `/api/machines/file?path=${encodeURIComponent(p)}`;
/** Upload one file for this project; `what` decides who may (see /api/machines/upload). Photos are made smaller first. */
export async function uploadMachineFile(pid: string, what: "doc" | "aadhaar" | "meter" | "diesel" | "quotation" | "proof", file: File): Promise<string> {
  const p = await prepareUpload(file); if (p.size > MAX_UPLOAD) throw new Error("The file is larger than 5 MB.");
  const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("what", what);
  const r = await fetch("/api/machines/upload", { method: "POST", body: fd }); if (!r.ok) throw new Error((await r.text()) || "Upload failed."); return (await r.json()).path as string;
}

export function useMachineData(pid: string, money: boolean, ready: boolean) {
  const [d, setD] = useState<MachineData>(EMPTY); const [missing, setMissing] = useState(""); const [loaded, setLoaded] = useState(false);
  async function load() {
    if (!pid || !ready) return; const sb = supabase();
    const h = await sb.from("equipment_hires").select("*").eq("project_id", pid).order("on_hire", { ascending: false });
    if (h.error) { setMissing(/equipment_hires|schema cache|does not exist/i.test(h.error.message) ? "Hires need the 2026-12-machines-hire.sql migration (and the other 2026-12-machines files). Run them in Supabase." : h.error.message); setLoaded(true); return; }
    const hires = (h.data || []) as Hire[]; const ids = hires.map((x) => x.id); const none = ["00000000-0000-0000-0000-000000000000"];
    const soft = async <T,>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => { const r = await q; return r.error ? [] : ((r.data || []) as T[]); };
    const [units, stints, operators, docs, waivers, buys, fills] = await Promise.all([
      soft<Unit>(sb.from("equipment_hire_units").select("*").in("hire_id", ids.length ? ids : none).order("from_date")),
      soft<Stint>(sb.from("equipment_operator_stints").select("*").in("hire_id", ids.length ? ids : none).order("from_date")),
      soft<Operator>(sb.from("equipment_operators").select("*").order("name")),
      soft<Doc>(sb.from("equipment_docs").select("*").order("uploaded_at", { ascending: false })),
      soft<Waiver>(sb.from("equipment_doc_waivers").select("*").order("waived_at", { ascending: false })),
      soft<Purchase>(sb.from("diesel_purchases").select("*").eq("project_id", pid).order("bought_on", { ascending: false })),
      soft<Fill>(sb.from("diesel_fills").select("*").eq("project_id", pid).order("filled_at", { ascending: false })),
    ]);
    let terms: Terms[] = [], pay: OpPay[] = [], payments: OpPayment[] = [], rooms: Room[] = [];
    if (money) {
      const sids = stints.map((s) => s.id);
      [terms, pay, payments, rooms] = await Promise.all([
        soft<Terms>(sb.from("equipment_hire_terms").select("*").in("hire_id", ids.length ? ids : none)),
        soft<OpPay>(sb.from("equipment_operator_pay").select("*").in("stint_id", sids.length ? sids : none)),
        soft<OpPayment>(sb.from("equipment_operator_payments").select("*").eq("project_id", pid).order("paid_on", { ascending: false })),
        soft<Room>(sb.from("accommodation_rooms").select("id, name, project_id").eq("project_id", pid).is("vacated_on", null).order("name")),
      ]);
      terms = terms.map((t) => ({ ...t, rent_month: num(t.rent_month), gst_pct: Number(t.gst_pct), hours_day: num(t.hours_day), ot_rate: num(t.ot_rate), sunday_rate: num(t.sunday_rate), breakdown_free_hours: num(t.breakdown_free_hours) }));
      pay = pay.map((p) => ({ ...p, amount: Number(p.amount) })); payments = payments.map((p) => ({ ...p, amount: Number(p.amount) }));
    }
    setD({ hires, units, stints, operators, docs, waivers, terms, buys, fills, pay, payments, rooms }); setMissing(""); setLoaded(true);
  }
  useEffect(() => { setLoaded(false); load(); }, [pid, money, ready]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { ...d, missing, loaded, reload: load };
}
