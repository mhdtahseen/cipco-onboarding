"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import type { Project } from "@/lib/types";
import { PageLoader } from "@/components/Loader";
import ErrorBoundary from "@/components/ErrorBoundary";
import { usePpe } from "@/components/ppe/usePpe";
import IssueTab from "@/components/ppe/IssueTab";
import PeopleTab from "@/components/ppe/PeopleTab";
import StockTab from "@/components/ppe/StockTab";
import DashboardTab from "@/components/ppe/DashboardTab";
import RequestsTab from "@/components/ppe/RequestsTab";
import SettingsTab from "@/components/ppe/SettingsTab";

// PPE register (2026-12-ppe.sql), per project: hand out PPE to named people, who holds what and for how long, stock and receiving from bills,
// the cost analysis, requests and orders, and (Admin) who hands it out and the norms. Who may hand out at a site is chosen per project.
type Tab = "issue" | "people" | "stock" | "dashboard" | "requests" | "settings";

export default function PpePage() {
  const { role, admin, staff } = useRole();
  const [projects, setProjects] = useState<Project[]>([]); const [pid, setPid] = useState(""); const [tab, setTab] = useState<Tab>("issue"); const [err, setErr] = useState("");
  useEffect(() => { (async () => {
    const { data, error } = await supabase().from("projects").select("*").order("name"); if (error) { setErr(error.message); return; }
    const list = ((data || []) as Project[]).sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === "active" ? -1 : 1));
    const want = new URLSearchParams(window.location.search); setProjects(list); setPid(list.some((x) => x.id === want.get("p")) ? want.get("p")! : list[0]?.id ?? "");
    const t = want.get("tab"); if (t && ["issue", "people", "stock", "dashboard", "requests", "settings"].includes(t)) setTab(t as Tab);
  })(); }, []);
  const P = usePpe(pid);
  const tabs: [Tab, string][] = [["issue", "Give PPE"], ["people", "People"], ["stock", "Stock"], ...((admin || staff || role === "viewer") ? [["dashboard", "Cost"] as [Tab, string]] : []), ["requests", "Requests"], ...(admin ? [["settings", "Settings"] as [Tab, string]] : [])];
  useEffect(() => { if (!P.loading && tab === "issue" && !P.canIssue && role) setTab("people"); }, [P.loading, P.canIssue, tab, role]);
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold sm:mr-auto">PPE</h1>
        {projects.length > 0 && <select className="inp w-full sm:!w-auto" aria-label="Project" value={pid} onChange={(e) => setPid(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status === "closed" ? " (closed)" : ""}</option>)}</select>}</div>
      {err && <p className="warn">{err}</p>}
      {P.missing ? <p className="card text-sm text-slate-600">The PPE register needs the 2026-12-ppe.sql migration.</p> : P.loading ? <PageLoader /> : <>
        <div role="tablist" className="flex border-b border-slate-200 overflow-x-auto">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab whitespace-nowrap ${tab === k ? "tab-on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>
        {P.err && <p className="warn">{P.err}</p>}
        <ErrorBoundary key={`${tab}-${pid}`} label="PPE">
          {tab === "issue" && <IssueTab P={P} projectId={pid} />}
          {tab === "people" && <PeopleTab P={P} />}
          {tab === "stock" && <StockTab P={P} projectId={pid} />}
          {tab === "dashboard" && <DashboardTab P={P} projectId={pid} />}
          {tab === "requests" && <RequestsTab P={P} projectId={pid} />}
          {tab === "settings" && admin && <SettingsTab P={P} projectId={pid} />}
        </ErrorBoundary>
      </>}
    </div>
  );
}
