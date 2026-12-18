"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { useRole } from "@/lib/roles";
import { keepProject, rememberedProject } from "@/lib/lastProject";
import SiteBills from "@/components/SiteBills";
import { useGas, type SupplyProject } from "@/components/supplies/useGas";
import { useEquipment } from "@/components/supplies/useEquipment";
import { useRentals } from "@/components/supplies/useRentals";
import GasRuns from "@/components/supplies/GasRuns";
import GasCharges from "@/components/supplies/GasCharges";
import { InlineLoader, PageLoader } from "@/components/Loader";

type Area = "gas" | "equipment" | "rented";
type GasTab = "stock" | "runs" | "charges" | "vendors";
type EqTab = "machines" | "diesel" | "bills";
const KEY = "cipco_supplies_view";

// Site supplies: three separate things, chosen with the large buttons at the top.
//   Gas           Stock (what is at the site, record a run) · Runs (each truck visit: challan, invoice, charges, JSL) · Charges (costs, payments, deposits) · Vendors & rates
//   Machines      Machines (what needs attention, a card per hired machine, each machine's own page) · Diesel · Bills & payments (with the vendors): docs/HIRED_MACHINES.md
//   Rented items  scaffolding and the like, by quantity and day, with a deposit (Operations / Admin); no documents
// Anything with a rupee value is only for Operations, Admin and the read-only Viewer.
export default function SiteSupplies() {
  const { role, money, staff } = useRole(); const today = istToday(); const [projects, setProjects] = useState<SupplyProject[]>([]); const [pid, setPid] = useState(""); const [loaded, setLoaded] = useState(false); const [pErr, setPErr] = useState("");
  const [area, setArea0] = useState<Area>("gas"); const [gTab, setGTab0] = useState<GasTab>("stock"); const [eTab, setETab0] = useState<EqTab>("machines");
  // the last view is remembered on this device
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(KEY) || "{}"); if (v.area === "gas" || v.area === "equipment" || v.area === "rented") setArea0(v.area); if (v.g) setGTab0(v.g); if (v.e === "machines" || v.e === "diesel" || v.e === "bills") setETab0(v.e); } catch { /* storage unavailable */ } }, []);
  const remember = (patch: Record<string, string>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(KEY) || "{}"), ...patch })); } catch { /* ignore */ } };
  const setArea = (a: Area) => { setArea0(a); remember({ area: a }); }; const setGTab = (t: GasTab) => { setGTab0(t); remember({ g: t }); }; const setETab = (t: EqTab) => { setETab0(t); remember({ e: t }); };
  useEffect(() => { (async () => { const { data, error } = await supabase().from("projects").select("id, name, location, status, closed_on").order("status").order("name"); if (error) { setPErr(error.message); setLoaded(true); return; } const pl = (data || []) as SupplyProject[]; setProjects(pl); setPid((c) => c || rememberedProject(pl) || pl[0]?.id || ""); setLoaded(true); })(); }, []);
  const project = projects.find((p) => p.id === pid);
  const gas = useGas(project, () => setGTab("stock")); const eq = useEquipment(project, (t) => { setETab(t); window.scrollTo({ top: 0 }); }); const rent = useRentals(project, eq.rentalVendors, eq.rentalAll);
  const gasTabs: [GasTab, string][] = [["stock", "Stock"], ["runs", "Runs"], ...(money ? ([["charges", "Charges"], ["vendors", "Vendors & rates"]] as [GasTab, string][]) : [])];
  const eqTabs: [EqTab, string][] = [["machines", "Machines"], ["diesel", "Diesel"], ...(money ? ([["bills", "Bills & payments"]] as [EqTab, string][]) : [])];
  useEffect(() => { if (!money && (gTab === "charges" || gTab === "vendors")) setGTab0("stock"); if (!money && eTab === "bills") setETab0("machines"); if (role && !staff && area === "rented") setArea0("equipment"); }, [money, staff, role, gTab, eTab, area]);
  const gasToday = gas.logItems.filter((x) => x.date === today).sort((a, b) => String(b.stamp).localeCompare(String(a.stamp)));
  const notes = [pErr, gas.err, eq.err].filter(Boolean), oks = [gas.msg, eq.msg].filter(Boolean);
  const big = (a: Area, title: string, sub: string) => <button type="button" role="tab" aria-selected={area === a} onClick={() => setArea(a)}
    className={`rounded-2xl border px-4 py-3 text-left transition-colors ${area === a ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
    <span className={`block text-base font-semibold ${area === a ? "text-blue-800" : ""}`}>{title}</span><span className={`block text-xs text-slate-500 ${staff ? "max-sm:hidden" : ""}`}>{sub}</span></button>;
  const subTabs = <T extends string>(tabs: [T, string][], cur: T, set: (t: T) => void) => <div role="tablist" className="flex gap-1 overflow-x-auto tabs-scroll border-b border-slate-200">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={cur === k} className={`tab whitespace-nowrap ${cur === k ? "tab-on" : ""}`} onClick={() => set(k)}>{l}</button>)}</div>;
  const entries = (items: { key: string; node: React.ReactNode }[], empty: string) => <div className="card !p-3"><div className="text-sm font-medium mb-1">Today's entries</div>{items.length ? <div className="divide-y divide-slate-100">{items.map((x) => <div key={x.key}>{x.node}</div>)}</div> : <p className="text-sm text-slate-500">{empty}</p>}</div>;

  return (
    <div className="space-y-4 mob">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold sm:mr-auto">Site supplies</h1>
        {projects.length > 0 && <select className="inp w-full sm:!w-auto max-w-full" aria-label="Project" value={pid} onChange={(e) => { setPid(e.target.value); keepProject(e.target.value); gas.closeForms(); }}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.location ? ` — ${p.location}` : ""}{p.status === "closed" ? " (closed)" : ""}</option>)}</select>}</div>
      <div role="tablist" aria-label="Supplies" className={`grid ${staff ? "grid-cols-3 sm:max-w-3xl" : "grid-cols-2 sm:max-w-xl"} gap-2 sm:gap-3`}>{big("gas", "Gas", "Cylinders, runs, charges")}{big("equipment", "Machines", "Cranes, faranas, forklifts, diesel")}{staff && big("rented", "Rented items", "Scaffolding and the like")}</div>
      {area === "gas" ? subTabs(gasTabs, gTab, setGTab) : area === "equipment" ? subTabs(eqTabs, eTab, setETab) : null}
      {notes.map((n, i) => <p key={i} className="warn" role="alert">{n}</p>)}{oks.map((n, i) => <p key={i} className="text-sm text-green-700" role="status">{n}</p>)}
      {!loaded ? <PageLoader /> : (gas.loading || eq.loading) ? <InlineLoader /> : null}
      {loaded && !projects.length && !pErr && <p className="text-slate-500">No projects{role === "supervisor" || role === "site_engineer" ? " assigned to you" : ""}.</p>}

      {pid && area === "gas" && <>
        {gTab === "stock" && <div className="space-y-4">{gas.todayNode}{entries(gasToday, "Nothing recorded today.")}</div>}
        {gTab === "runs" && <GasRuns c={gas.ctx} />}
        {gTab === "charges" && money && <GasCharges c={gas.ctx} deposits={gas.depositsNode} />}
        {gTab === "vendors" && money && gas.setupNode}
      </>}

      {pid && area === "equipment" && <>
        {eTab === "machines" && eq.machinesNode}
        {eTab === "diesel" && eq.dieselNode}
        {eTab === "bills" && money && <div className="space-y-4"><SiteBills projectId={pid} onChange={eq.reload} sources={[{ kind: "equipment", label: "Equipment", vendors: eq.billVendors, stretches: eq.stretches, compute: (v, f, t) => (eq.stretches.some((s) => s.vendor_id === v) ? (() => { const a = eq.monthlyCompute(v, f, t), b = rent.compute(v, f, t); return { amount: Math.round((a.amount + b.amount) * 100) / 100, lines: [...a.lines, ...b.lines], warn: [a.warn, b.warn].filter(Boolean).join(" · ") }; })() : (() => { const a = eq.compute(v, f, t), b = rent.compute(v, f, t); return { amount: Math.round((a.amount + b.amount) * 100) / 100, lines: [...a.lines, ...b.lines], warn: [a.warn, b.warn].filter(Boolean).join(" · ") }; })()) }]} />{eq.vendorsNode}</div>}
      </>}
      {pid && area === "rented" && staff && rent.node}
    </div>
  );
}
