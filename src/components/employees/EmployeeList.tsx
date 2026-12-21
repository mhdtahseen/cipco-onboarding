"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { swrDrop, swrGet, swrSet } from "@/lib/swr";
import { supabase } from "@/lib/supabase/client";
import type { Project } from "@/lib/types";
import { STAGES, stageIndex, stageLabel } from "@/lib/pipeline";
import { EXIT_FILTERS, LIST_COLUMNS, PILES, SORT_LABEL, exitMatches, matches, pileOfRow, sortRows, type ExitFilter, type ExitSummary, type ListRow, type Pile, type SortKey } from "@/lib/employeeList";
import { Icon } from "../NavIcons";
import { useRole } from "@/lib/roles";
import { EmployeeCards, EmployeeTable, type OnCallState, type SiteState } from "./EmployeeTable";
import CatchupGaps from "./CatchupGaps";
import GatePassOverview from "../gatepass/GatePassOverview";

export const LIST_QS_KEY = "cipco_emp_list_qs";   // the employee page reads this so "← Employees" returns to the same filtered list
const isPile = (x: string | null): x is Pile => x === "process" || x === "onboarded" || x === "offboarded" || x === "rejected";
const isSort = (x: string | null): x is SortKey => !!x && x in SORT_LABEL;

export default function EmployeeList() {
  const router = useRouter(); const path = usePathname(); const sp = useSearchParams();
  // Filters live in the address bar, so Back, refresh and "← Employees" all return to the same view.
  const pile: Pile = isPile(sp.get("pile")) ? (sp.get("pile") as Pile) : "process";
  const exf = (EXIT_FILTERS.find((f) => f.key === sp.get("exit"))?.key ?? "") as ExitFilter;
  const stage = sp.get("stage") || ""; const ocf = sp.get("oc") || ""; const siteOnly = sp.get("site") === "1";   // only joiners from the sites waiting for approval
   const proj = sp.get("project") || ""; const qParam = sp.get("q") || "";
  const sort: SortKey = isSort(sp.get("sort")) ? (sp.get("sort") as SortKey) : "newest"; const dir: "asc" | "desc" = sp.get("dir") === "asc" ? "asc" : sp.get("dir") === "desc" ? "desc" : sort === "newest" || sort === "updated" ? "desc" : "asc";
  const setParams = useCallback((patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString()); Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    const s = n.toString(); router.replace(s ? `${path}?${s}` : path, { scroll: false });
  }, [sp, router, path]);
  useEffect(() => { try { sessionStorage.setItem(LIST_QS_KEY, sp.toString()); } catch { /* storage unavailable */ } }, [sp]);

  const snap = swrGet<{ rows: ListRow[]; docs: Record<string, number>; projects: Project[] }>("employees");   // last result, shown at once while a fresh one loads
  const [rows, setRows] = useState<ListRow[]>(snap?.rows ?? []); const [docs, setDocs] = useState<Record<string, number>>(snap?.docs ?? {}); const [projects, setProjects] = useState<Project[]>(snap?.projects ?? []);
  const [loading, setLoading] = useState(!snap); const [err, setErr] = useState(""); const [sel, setSel] = useState<string[]>([]); const [q, setQ] = useState(qParam); const [filters, setFilters] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [exits, setExits] = useState<Record<string, ExitSummary>>({});
  const [site, setSite] = useState<Record<string, SiteState>>({});
  const [oncall, setOncall] = useState<Record<string, OnCallState>>({});   // on-call people: on a visit now, or off site (2026-12-on-call.sql)
  const { admin, staff } = useRole();

  const load = useCallback(async () => {
    if (!swrGet("employees")) setLoading(true); setErr(""); const sb = supabase();   // with something already on screen there is nothing to wait for
    // the three requests do not depend on each other, so they go together (they used to run one after the other)
    const [pr, em, dc] = await Promise.all([sb.from("projects").select("*").order("name"), sb.from("employees").select(LIST_COLUMNS).order("created_at", { ascending: false }), sb.from("employee_documents").select("employee_id,status").neq("doc_type", "resume")]);
    if (em.error) { setErr(em.error.message); setLoading(false); return; }
    const rw = (em.data || []) as unknown as ListRow[]; const pj = (pr.data || []) as Project[];   // projects are empty until the projects migration has been run
    const c: Record<string, number> = {}; (dc.data || []).forEach((x: any) => { if (x.status === "verified" || x.status === "received") c[x.employee_id] = (c[x.employee_id] || 0) + 1; });
    setRows(rw); setProjects(pj); setDocs(c); setLoading(false);
    // joiners added from a site and not decided yet (New joiners: 2026-12-new-joiners.sql); nothing before that migration
    const ji = await sb.from("form_invites").select("employee_id, status").in("source", ["supervisor", "site_link"]).is("decided_at", null).in("status", ["sent", "returned", "submitted", "applied"]);
    if (!ji.error) { const m: Record<string, SiteState> = {}; (ji.data || []).forEach((x: { employee_id: string; status: string }) => { if (m[x.employee_id] !== "waiting") m[x.employee_id] = x.status === "submitted" || x.status === "applied" ? "waiting" : "link"; }); setSite(m); }
    // on-call people (nothing before the on-call migration): posted to a project = on a visit now
    const ocq = await sb.from("employees").select("id, project_id").eq("engagement", "on_call");
    if (!ocq.error) { const m: Record<string, OnCallState> = {}; (ocq.data || []).forEach((x: { id: string; project_id: string | null }) => { m[x.id] = x.project_id ? "on" : "off"; }); setOncall(m); }
    // each person's latest exit, for the Offboarded list (nothing until the offboarding migration is run)
    const [xs, its] = await Promise.all([sb.from("employee_exits").select("id,employee_id,exit_type,status,rehire,created_at").neq("status", "cancelled").order("created_at"), sb.from("employee_exit_items").select("exit_id")]);
    if (!xs.error) {
      const n: Record<string, number> = {}; (its.data || []).forEach((i: { exit_id: string }) => { n[i.exit_id] = (n[i.exit_id] || 0) + 1; });
      const m: Record<string, ExitSummary> = {}; (xs.data || []).forEach((x: { id: string; employee_id: string; exit_type: string; status: string; rehire: string }) => { m[x.employee_id] = { exit_type: x.exit_type, status: x.status, rehire: x.rehire, done: n[x.id] || 0 }; });
      setExits(m);
    }
    swrSet("employees", { rows: rw, docs: c, projects: pj });
  }, []);
  useEffect(() => { load(); }, [load]);

  // typing updates the box at once; the address bar follows a moment later
  useEffect(() => { const t = setTimeout(() => { if (q !== qParam) setParams({ q: q || null }); }, 250); return () => clearTimeout(t); }, [q]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQ(qParam); }, [qParam]);

  // Everything is filtered by project and search first, so the pile and stage counts always describe what you would see.
  const base = useMemo(() => rows.filter((r) => !proj || r.project_id === proj).filter((r) => matches(r, qParam)), [rows, proj, qParam]);
  const inPile = useMemo(() => base.filter((r) => pileOfRow(r) === pile), [base, pile]);
  const shown = useMemo(() => sortRows(inPile.filter((r) => (pile !== "process" || !stage || r.stage === stage) && (pile !== "process" || !siteOnly || site[r.id] === "waiting") && (pile !== "offboarded" || exitMatches(exits[r.id], exf)) && (pile !== "onboarded" || !ocf || (ocf === "regular" ? !oncall[r.id] : ocf === "on" || ocf === "off" ? oncall[r.id] === ocf : !!oncall[r.id]))), sort, dir, stageIndex), [inPile, pile, stage, siteOnly, site, sort, dir, exits, exf, ocf, oncall]);
  const exitCount = (f: ExitFilter) => inPile.filter((r) => exitMatches(exits[r.id], f)).length;
  const pileCount = (k: Pile) => base.filter((r) => pileOfRow(r) === k).length;
  const stageCount = (k: string) => base.filter((r) => pileOfRow(r) === "process" && r.stage === k).length;
  // The ImportEmployee sheet, two ways (2026-12-client-codes.sql):
  //   for the client (JSL): only the chosen people at a client that numbers our people; anyone without a code gets the next one first (shown and
  //     confirmed; permanent once given); the sheet's EmployeeNo is the client employee code (CIPCO019…)
  //   for us: EmployeeNo is our CIP-EMP number; nothing is given or saved
  async function exportChosen(ids: string[], forClient: boolean) {
    if (!forClient) { window.location.href = `/api/export/excel?ids=${ids.join(",")}`; return; }
    const sb = supabase(); const dry = await sb.rpc("client_codes_assign", { p_employees: ids, p_dry: true });
    if (dry.error) { setMsg(/client_codes_assign|schema cache/i.test(dry.error.message) ? "Client employee codes need the 2026-12-client-codes.sql migration." : dry.error.message); return; }
    const got = (dry.data || []) as { employee_id: string; full_name: string; code: string; client: string; is_new: boolean }[];
    if (!got.length) { setMsg("None of the selected people are on a project whose client numbers our people (JSL)."); return; }
    const out = ids.length - got.length; const nw = got.filter((x) => x.is_new);
    const text = [nw.length ? `New client employee codes for ${nw.length} ${nw.length === 1 ? "person" : "people"} (permanent once given):\n${nw.map((x) => `${x.full_name} → ${x.code} (${x.client})`).join("\n")}` : "Everyone selected already has a client employee code.",
      out ? `\n${out} selected ${out === 1 ? "person is" : "people are"} not at such a client and ${out === 1 ? "is" : "are"} left out of this sheet.` : ""].join("\n");
    if (!confirm(`${text}\n\n${nw.length ? "Give these codes and export the sheet for the client?" : "Export the sheet for the client?"}`)) return;
    if (nw.length) {
      const r = await sb.rpc("client_codes_assign", { p_employees: ids, p_dry: false });
      if (r.error) { setMsg(r.error.message); return; }
      setMsg(`Client employee codes given: ${((r.data || []) as { full_name: string; code: string; is_new: boolean }[]).filter((x) => x.is_new).map((x) => `${x.full_name} ${x.code}`).join(", ")}`);
    }
    window.location.href = `/api/export/excel?ids=${got.map((x) => x.employee_id).join(",")}&codes=client`;
  }
  // ESIC Insurance Numbers read from the e-Pehchan cards already uploaded (src/lib/esicBatch.ts): a few at a time, until none are left;
  // only numbers that pass every check are saved, the rest are listed to check by hand
  async function readEsic() {
    if (!confirm("Read the ESIC Insurance Number from every uploaded e-Pehchan card, for people with no ESIC number yet?\n\nA number is saved only when the name (and date of birth) on the card match the record; the others are listed for you to check.")) return;
    setBusy(true); const saved: string[] = [], check: string[] = [];
    for (let round = 0; round < 20; round++) {
      setMsg(`Reading ESIC cards… ${saved.length} saved so far`);
      const r = await fetch("/api/ai/read-esic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
      if (!r.ok) { check.push(await r.text()); break; }
      const j = (await r.json()) as { results: { name: string; status: string; number?: string; reason: string }[]; remaining: number };
      j.results.forEach((x) => (x.status === "saved" ? saved.push(`${x.name} ${x.number}`) : x.status !== "skipped" && check.push(`${x.name}: ${x.reason}`)));
      if (!j.remaining || !j.results.length) break;
    }
    setBusy(false); setMsg(""); swrDrop("employees");
    alert([saved.length ? `Saved (${saved.length}):\n${saved.join("\n")}` : "No ESIC numbers saved.", check.length ? `\nTo check by hand (${check.length}):\n${check.join("\n")}` : ""].join("\n"));
  }
  const live = sel.filter((id) => rows.some((r) => r.id === id)); const hidden = live.filter((id) => !shown.some((r) => r.id === id)).length;
  const toApprove = base.filter((r) => pileOfRow(r) === "process" && site[r.id] === "waiting").length;
  const filtersOn = (proj ? 1 : 0) + (stage ? 1 : 0) + (siteOnly ? 1 : 0) + (sort !== "newest" ? 1 : 0);

  const onSort = (k: SortKey) => setParams(k === sort ? { dir: dir === "asc" ? "desc" : "asc" } : { sort: k === "newest" ? null : k, dir: null });
  const empty = qParam ? "Nothing matches your search." : proj || stage || exf || siteOnly ? "Nobody here with these filters." : pile === "offboarded" ? "Nobody has left yet. People appear here the day after their last working day." : pile === "rejected" ? "Nobody has been rejected or declined." : pile === "onboarded" ? "Nobody has been marked Onboarded yet." : "No candidates here yet.";
  const clearAll = () => { setQ(""); setParams({ q: null, stage: null, project: null, sort: null, dir: null, exit: null, site: null, oc: null }); };
  const emptyAction = qParam || proj || stage || exf || siteOnly ? <button className="btn btn-sm" onClick={clearAll}>Clear search and filters</button> : pile === "process" ? <Link className="btn btn-primary btn-sm" href="/employees/new">+ New candidate</Link> : undefined;

  async function bulk(patch: Record<string, any>, done: string, confirmText?: string) {
    if (!live.length || (confirmText && !confirm(confirmText))) return;
    return bulkIds(live, patch, done);
  }
  async function bulkIds(ids: string[], patch: Record<string, any>, done: string) {
    if (!ids.length) return;
    setBusy(true); setMsg("");
    const { error } = await supabase().from("employees").update({ ...patch, updated_at: new Date().toISOString() }).in("id", ids);
    setBusy(false); if (error) { setMsg(error.message); return; }
    setRows((rs) => rs.map((r) => (ids.includes(r.id) ? { ...r, ...patch, updated_at: new Date().toISOString() } : r))); swrDrop("employees"); setMsg(`${done} for ${ids.length} ${ids.length === 1 ? "person" : "people"} ✓`); setSel([]); setTimeout(() => setMsg(""), 3000);
  }
  const moveStage = (k: string) => {
    if (!k) return;
    // joiners from a site not approved yet are onboarded only by approving them on their page (that also opens their catch-up)
    const held = k === "onboarded" ? live.filter((id) => site[id]) : [];
    if (held.length) {
      const names = held.map((id) => rows.find((r) => r.id === id)?.full_name).filter(Boolean).join(", ");
      if (held.length === live.length) { alert(`${names} ${held.length === 1 ? "is a new joiner" : "are new joiners"} from the site, not approved yet. Approve them on their page: that marks them Onboarded.`); return; }
      if (!confirm(`${names} ${held.length === 1 ? "is a new joiner" : "are new joiners"} from the site, not approved yet, and will be left out (approve them on their page). Move the other ${live.length - held.length} to Onboarded? They will appear in the Onboarded list.`)) return;
      const ids = live.filter((id) => !site[id]); return bulkIds(ids, { stage: k }, "Moved to Onboarded");
    }
    bulk({ stage: k }, `Moved to ${stageLabel(k)}`, `Move ${live.length} ${live.length === 1 ? "person" : "people"} to ${stageLabel(k)}?${k === "onboarded" ? " They will appear in the Onboarded list." : ""}`);
  };
  const assignProject = (id: string) => { const p = projects.find((x) => x.id === id); if (p) bulk({ project: p.name, project_id: p.id, ...(p.location ? { site_location: p.location } : {}) }, `Assigned to ${p.name}`, `Assign ${live.length} ${live.length === 1 ? "person" : "people"} to ${p.name}? Their work location changes to the project's.`); };

  const filterControls = (
    <>
      {projects.length > 0 && <select className="inp md:!w-48" aria-label="Filter by project" value={proj} onChange={(e) => { setParams({ project: e.target.value || null }); setSel([]); }}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status === "closed" ? " (closed)" : ""}</option>)}</select>}
      <select className="inp md:hidden" aria-label="Sort by" value={sort} onChange={(e) => setParams({ sort: e.target.value === "newest" ? null : e.target.value, dir: null })}>{(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>Sort: {SORT_LABEL[k]}</option>)}</select>
    </>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="sm:mr-auto w-full sm:w-auto"><h1 className="text-xl font-bold">Employees</h1><p className="text-sm text-slate-500">Candidates in hiring and onboarded staff</p></div>
        <details className="relative">
          <summary className="btn list-none [&::-webkit-details-marker]:hidden"><Icon name="download" className="h-4 w-4" />Export<Icon name="chevron-down" className="h-4 w-4" /></summary>
          <div className="pop absolute right-0 z-20 mt-1 w-72 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-1 shadow-lg text-sm">
            <a className="block rounded-lg px-3 py-2 hover:bg-slate-100" href="/api/export/excel">Excel — all employees (CIP-EMP numbers)</a>
            {live.length > 0 && <button type="button" className="block w-full text-left rounded-lg px-3 py-2 hover:bg-slate-100" onClick={() => exportChosen(live, false)}>Excel — selected ({live.length}), CIP-EMP numbers</button>}
            {live.length > 0 ? <button type="button" className="block w-full text-left rounded-lg px-3 py-2 hover:bg-slate-100 font-medium" onClick={() => exportChosen(live, true)}>Excel for JSL — selected ({live.length}), client employee codes</button> : <span className="block rounded-lg px-3 py-2 text-slate-400">Excel — selected (tick rows first)</span>}
            {admin && <button type="button" disabled={busy} className="block w-full text-left rounded-lg px-3 py-2 hover:bg-slate-100 border-t border-slate-100" onClick={readEsic}>Read ESIC numbers from uploaded e-Pehchan cards</button>}
          </div>
        </details>
        <Link className="btn btn-primary flex-1 sm:flex-none justify-center" href="/employees/new">+ New candidate</Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full md:w-72">
          <input className="inp !pr-9" type="search" placeholder="Search name, role, project, phone…" aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button type="button" aria-label="Clear search" onClick={() => { setQ(""); setParams({ q: null }); }} className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 grid place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><Icon name="x" className="h-4 w-4" /></button>}
        </div>
        <div className="hidden md:flex items-center gap-2">{filterControls}</div>
        <button type="button" className="btn md:hidden" aria-expanded={filters} onClick={() => setFilters(!filters)}>Filters{filtersOn ? ` (${filtersOn})` : ""}<Icon name="chevron-down" className={`h-4 w-4 transition-transform ${filters ? "rotate-180" : ""}`} /></button>
        {(filtersOn > 0 || qParam) && <button type="button" className="text-sm text-blue-700 hover:underline" onClick={clearAll}>Clear all</button>}
      </div>
      {filters && <div className="md:hidden grid gap-2">{filterControls}</div>}

      <div role="tablist" aria-label="Employee lists" className="flex border-b border-slate-200 overflow-x-auto">
        {PILES.map((p) => <button key={p.key} role="tab" aria-selected={pile === p.key} className={`tab ${pile === p.key ? "tab-on" : ""}`} onClick={() => { setParams({ pile: p.key === "process" ? null : p.key, stage: null, exit: null, site: null }); setSel([]); }}>{p.label} <span className="text-slate-500 font-normal">({pileCount(p.key)})</span></button>)}
      </div>
      {pile === "process" && <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap" aria-label="Filter by stage">
        <button className={`chip ${!stage && !siteOnly ? "chip-on" : ""}`} onClick={() => setParams({ stage: null, site: null })}>All stages</button>
        {(toApprove > 0 || siteOnly) && <button className={`chip ${siteOnly ? "chip-on" : "!border-sky-300 !bg-sky-50 !text-sky-900"}`} aria-pressed={siteOnly} onClick={() => setParams({ site: siteOnly ? null : "1", stage: null })}>From site · to approve <span className="text-slate-500">{toApprove}</span></button>}
        {STAGES.filter((s) => s.key !== "onboarded").map((s) => <button key={s.key} className={`chip ${stage === s.key ? "chip-on" : ""}`} aria-pressed={stage === s.key} onClick={() => setParams({ stage: stage === s.key ? null : s.key, site: null })}>{s.label} <span className="text-slate-500">{stageCount(s.key)}</span></button>)}
      </div>}

      {pile === "onboarded" && inPile.some((r) => oncall[r.id]) && <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap" aria-label="Filter by employment">
        {([["", "Everyone", inPile.length], ["regular", "Regular", inPile.filter((r) => !oncall[r.id]).length], ["on", "On-call · on site", inPile.filter((r) => oncall[r.id] === "on").length], ["off", "On-call · off site", inPile.filter((r) => oncall[r.id] === "off").length]] as [string, string, number][])
          .map(([k, label, n]) => <button key={k || "all"} className={`chip ${ocf === k ? "chip-on" : ""}`} aria-pressed={ocf === k} onClick={() => { setParams({ oc: k || null }); setSel([]); }}>{label} <span className="text-slate-500">{n}</span></button>)}
      </div>}

      {pile === "offboarded" && <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap" aria-label="Filter offboarded">
        {EXIT_FILTERS.map((f) => <button key={f.key || "all"} className={`chip ${exf === f.key ? "chip-on" : ""}`} aria-pressed={exf === f.key} onClick={() => setParams({ exit: f.key || null })}>{f.label} <span className="text-slate-500">{exitCount(f.key)}</span></button>)}
      </div>}

      {pile === "process" && !siteOnly && toApprove > 0 && <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 flex flex-wrap items-center gap-2" data-joiners-waiting>
        <span><b>{toApprove}</b> new joiner{toApprove === 1 ? "" : "s"} from the sites filled in their details and {toApprove === 1 ? "is" : "are"} waiting for your approval.</span>
        <button type="button" className="btn btn-sm" onClick={() => setParams({ site: "1", stage: null })}>Show {toApprove === 1 ? "them" : "all"}</button></div>}
      {pile === "process" && <CatchupGaps />}
      <GatePassOverview canEdit={staff} office={staff} />
      {err && <div className="warn !text-sm flex flex-wrap items-center gap-3"><span>Couldn't load the list: {err}</span><button className="btn btn-sm" onClick={load}>Try again</button></div>}
      {live.length > 0 && <div className="card !py-2 !px-3 flex flex-wrap items-center gap-2 text-sm sticky top-14 z-10 border-blue-200 bg-blue-50/60">
        <b>{live.length} selected</b>{hidden > 0 && <span className="text-xs text-slate-500">({hidden} hidden by filters)</span>}
        {pile === "process" && <select className="inp !w-auto" aria-label="Move selected to stage" disabled={busy} value="" onChange={(e) => moveStage(e.target.value)}><option value="">Move to stage…</option>{STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>}
        {pile !== "rejected" && pile !== "offboarded" && projects.length > 0 && <select className="inp !w-auto" aria-label="Assign selected to project" disabled={busy} value="" onChange={(e) => assignProject(e.target.value)}><option value="">Assign to project…</option>{projects.filter((p) => p.status === "active").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <button type="button" className="btn btn-sm" onClick={() => exportChosen(live, false)}>Export</button><button type="button" className="btn btn-sm" onClick={() => exportChosen(live, true)}>Export for JSL</button>
        <button className="btn btn-sm ml-auto" onClick={() => setSel([])}>Clear selection</button>
      </div>}
      {msg && <p role="status" className="text-sm text-slate-600">{msg}</p>}

      {!loading && !err && <p className="text-xs text-slate-500" aria-live="polite">Showing {shown.length} of {rows.filter((r) => pileOfRow(r) === pile).length}</p>}
      <EmployeeCards rows={shown} pile={pile} sel={sel} setSel={setSel} docs={docs} exits={exits} loading={loading} empty={empty} emptyAction={emptyAction} site={site} oncall={oncall} />
      <EmployeeTable rows={shown} pile={pile} sel={sel} setSel={setSel} docs={docs} exits={exits} loading={loading} empty={empty} emptyAction={emptyAction} site={site} oncall={oncall} sort={sort} dir={dir} onSort={onSort} />
    </div>
  );
}
