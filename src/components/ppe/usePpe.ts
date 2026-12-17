"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import type { PpeIssue, PpeItem, PpeKit, PpePolicy } from "@/lib/ppe";

// Everything the PPE page needs for one project (2026-12-ppe.sql): the catalogue, kits, policy, every issue at the site, its stock and moves,
// the people (names from the attendance roster, so a Supervisor can see them too) and whether the signed-in person may hand out PPE here.
export type PpeStock = { item_id: string; ok: number; damaged: number; received: number; issued: number; returned: number; counted: number; lost: number; moved: number; unit_cost: number };
export type PpePerson = { employee_id: string; full_name: string; emp_no: string | null; designation: string | null; join_date: string | null; duty_to?: string | null };
export const PPE_FROM = "2026-01-01";

export function usePpe(projectId: string) {
  const [items, setItems] = useState<PpeItem[]>([]); const [kits, setKits] = useState<PpeKit[]>([]); const [policy, setPolicy] = useState<PpePolicy | null>(null);
  const [issues, setIssues] = useState<PpeIssue[]>([]); const [stock, setStock] = useState<PpeStock[]>([]); const [people, setPeople] = useState<PpePerson[]>([]);
  const [canIssue, setCanIssue] = useState(false); const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true); const [missing, setMissing] = useState(false); const [err, setErr] = useState("");
  const load = useCallback(async () => {
    if (!projectId) return; setErr(""); const sb = supabase(); const today = istToday();
    const [it, k, po, is, st, ro, ci, up] = await Promise.all([
      sb.from("ppe_items").select("*").order("sort_order"), sb.from("ppe_kits").select("*"), sb.from("ppe_policy").select("*").eq("id", 1).maybeSingle(),
      sb.from("ppe_issues").select("*").eq("project_id", projectId).order("issued_on", { ascending: false }).order("created_at", { ascending: false }),
      sb.rpc("ppe_stock", { p_project: projectId }), sb.rpc("attendance_roster", { p_project: projectId, p_from: PPE_FROM, p_to: today }),
      sb.rpc("ppe_can_issue", { p_project: projectId }), sb.from("user_profiles").select("user_id, full_name")]);
    if (it.error) { setMissing(true); setLoading(false); return; }
    const n = (x: any, keys: string[]) => { const o = { ...x }; keys.forEach((k) => (o[k] = Number(o[k] ?? 0))); return o; };
    setItems(((it.data || []) as PpeItem[]).map((x) => n(x, ["life_days", "default_cost", "sort_order"])));
    setKits(((k.data || []) as PpeKit[]).map((x) => n(x, ["qty"]))); setPolicy(po.data ? n(po.data, ["low_weeks", "early_pct"]) as PpePolicy : null);
    setIssues(((is.data || []) as PpeIssue[]).map((x) => n(x, ["qty", "unit_cost"])));
    setStock(((st.data || []) as PpeStock[]).map((x) => n(x, ["ok", "damaged", "received", "issued", "returned", "counted", "lost", "moved", "unit_cost"])));
    setPeople(((ro.data || []) as PpePerson[]).sort((a, b) => a.full_name.localeCompare(b.full_name))); setCanIssue(!!ci.data);
    setNames(Object.fromEntries(((up.data || []) as { user_id: string; full_name: string }[]).map((x) => [x.user_id, x.full_name])));
    if (is.error || st.error) setErr((is.error || st.error)!.message); setLoading(false);
  }, [projectId]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.item_id, i])), [items]);
  const personMap = useMemo(() => new Map(people.map((p) => [p.employee_id, p])), [people]);
  return { items, itemMap, kits, policy, issues, stock, people, personMap, canIssue, names, loading, missing, err, load };
}
export type Ppe = ReturnType<typeof usePpe>;
export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const dm = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
export const q1 = (n: number) => String(Math.round(n * 10) / 10);
