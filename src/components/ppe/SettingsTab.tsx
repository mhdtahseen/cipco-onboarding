"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { type PpeItem } from "@/lib/ppe";
import { type Ppe } from "./usePpe";

// PPE settings (Admin): who hands out PPE at this project (storekeepers by name, and / or its Site Engineers, and / or its Supervisors), and the norms.
export default function SettingsTab({ P, projectId }: { P: Ppe; projectId: string }) {
  const [site, setSite] = useState({ se: true, sup: false }); const [keepers, setKeepers] = useState<string[]>([]);
  const [users, setUsers] = useState<{ id: string; name: string; role: string; here: boolean }[]>([]); const [edit, setEdit] = useState<Record<string, Partial<PpeItem>>>({});
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  useEffect(() => { let on = true; (async () => {
    const sb = supabase();
    const [s, k, pr, ro, up] = await Promise.all([sb.from("ppe_sites").select("*").eq("project_id", projectId).maybeSingle(), sb.from("ppe_storekeepers").select("user_id").eq("project_id", projectId),
      sb.from("user_profiles").select("user_id, full_name, disabled_at"), sb.from("user_roles").select("user_id, role"), sb.from("user_projects").select("user_id, project_id").eq("project_id", projectId)]);
    if (!on) return;
    setSite({ se: s.data ? !!s.data.by_site_engineer : true, sup: s.data ? !!s.data.by_supervisor : false }); setKeepers(((k.data || []) as { user_id: string }[]).map((x) => x.user_id));
    const role = new Map(((ro.data || []) as { user_id: string; role: string }[]).map((x) => [x.user_id, x.role])); const here = new Set(((up.data || []) as { user_id: string }[]).map((x) => x.user_id));
    setUsers(((pr.data || []) as { user_id: string; full_name: string; disabled_at: string | null }[]).filter((u) => !u.disabled_at && role.get(u.user_id) && role.get(u.user_id) !== "admin")
      .map((u) => ({ id: u.user_id, name: u.full_name, role: role.get(u.user_id)!, here: here.has(u.user_id) })).sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name)));
  })(); return () => { on = false; }; }, [projectId]);
  async function saveSite() {
    setBusy("site"); const { error } = await supabase().rpc("ppe_site_set", { p_project: projectId, p_by_site_engineer: site.se, p_by_supervisor: site.sup, p_storekeepers: keepers }); setBusy("");
    if (error) { setErr(error.message); setOk(""); } else { setOk("Saved ✓"); setErr(""); P.load(); }
  }
  async function saveItem(it: PpeItem) {
    const e = edit[it.item_id]; if (!e) return; setBusy(it.item_id);
    const { error } = await supabase().rpc("ppe_item_set", { p_item: it.item_id, p_life: e.life_days ?? null, p_returnable: e.returnable ?? null, p_exchange: e.exchange ?? null, p_sized: e.sized ?? null, p_default_cost: e.default_cost ?? null, p_active: e.active ?? null });
    setBusy(""); if (error) { setErr(error.message); setOk(""); } else { const x = { ...edit }; delete x[it.item_id]; setEdit(x); setOk(`${it.label} saved ✓`); setErr(""); P.load(); }
  }
  const ROLE: Record<string, string> = { staff: "Operations", site_engineer: "Site Engineer", supervisor: "Supervisor", attendance: "Supervisor", viewer: "Viewer" };
  return (
    <div className="space-y-4" data-ppe-settings>
      <div className="card space-y-2 text-sm">
        <h3 className="font-semibold">Who hands out PPE at this project</h3>
        <p className="text-xs text-slate-500">Admins and Operations always can. Choose any of these for this project.</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={site.se} onChange={(e) => setSite({ ...site, se: e.target.checked })} /> The project's Site Engineers</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={site.sup} onChange={(e) => setSite({ ...site, sup: e.target.checked })} /> The project's Supervisors</label>
        <div><div className="lbl">Storekeepers (by name)</div>
          <div className="flex flex-wrap gap-1.5">{users.map((u) => <label key={u.id} className={`chip ${keepers.includes(u.id) ? "chip-on" : ""}`}><input type="checkbox" className="sr-only" checked={keepers.includes(u.id)} onChange={(e) => setKeepers(e.target.checked ? [...keepers, u.id] : keepers.filter((x) => x !== u.id))} />{u.name} <span className="text-[10px] opacity-70">{ROLE[u.role] ?? u.role}{u.here ? "" : " · other project"}</span></label>)}</div></div>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy === "site"} onClick={saveSite}>Save</button>
      </div>
      <div className="card !p-0 overflow-x-auto">
        <div className="px-4 pt-3"><h3 className="font-semibold text-sm">Norms</h3><p className="text-xs text-slate-500">Expected life: one should last this long; a reissue sooner is flagged. Returnable: comes back on leaving. Exchange: the old one comes back before a new one. Default cost: for stock with no bill behind it.</p></div>
        <ul className="sm:hidden divide-y divide-slate-100 text-sm">{P.items.map((it) => { const e = { ...it, ...(edit[it.item_id] ?? {}) }; const ch = (p: Partial<PpeItem>) => setEdit({ ...edit, [it.item_id]: { ...(edit[it.item_id] ?? {}), ...p } }); return (
          <li key={it.item_id} className="px-4 py-3 space-y-2"><b>{it.label}</b>
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-500"><label>Life (days)<input className="inp mt-1" inputMode="numeric" value={e.life_days} onChange={(x) => ch({ life_days: Number(x.target.value) || 0 })} /></label>
              <label>Default cost ₹<input className="inp mt-1" inputMode="decimal" value={e.default_cost} onChange={(x) => ch({ default_cost: Number(x.target.value) || 0 })} /></label></div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{([["returnable", "Returnable"], ["exchange", "Exchange"], ["sized", "Size"], ["active", "In use"]] as const).map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={!!e[k]} onChange={(x) => ch({ [k]: x.target.checked })} />{l}</label>)}</div>
            {edit[it.item_id] && <button type="button" className="btn btn-sm" disabled={busy === it.item_id} onClick={() => saveItem(it)}>Save</button>}</li>); })}</ul>
        <table className="hidden sm:table w-full text-sm min-w-[40rem]"><thead className="text-[11px] uppercase text-slate-500"><tr><th className="text-left p-2.5">Item</th><th>Life (days)</th><th>Returnable</th><th>Exchange</th><th>Size</th><th>Default cost ₹</th><th>In use</th><th /></tr></thead>
          <tbody className="divide-y divide-slate-100">{P.items.map((it) => { const e = { ...it, ...(edit[it.item_id] ?? {}) }; const ch = (p: Partial<PpeItem>) => setEdit({ ...edit, [it.item_id]: { ...(edit[it.item_id] ?? {}), ...p } }); return (
            <tr key={it.item_id}><td className="p-2.5 font-medium">{it.label}</td>
              <td className="text-center"><input className="inp !w-20 text-center" inputMode="numeric" value={e.life_days} onChange={(x) => ch({ life_days: Number(x.target.value) || 0 })} /></td>
              <td className="text-center"><input type="checkbox" checked={e.returnable} onChange={(x) => ch({ returnable: x.target.checked })} /></td>
              <td className="text-center"><input type="checkbox" checked={e.exchange} onChange={(x) => ch({ exchange: x.target.checked })} /></td>
              <td className="text-center"><input type="checkbox" checked={e.sized} onChange={(x) => ch({ sized: x.target.checked })} /></td>
              <td className="text-center"><input className="inp !w-24 text-center" inputMode="decimal" value={e.default_cost} onChange={(x) => ch({ default_cost: Number(x.target.value) || 0 })} /></td>
              <td className="text-center"><input type="checkbox" checked={e.active} onChange={(x) => ch({ active: x.target.checked })} /></td>
              <td className="pr-2">{edit[it.item_id] && <button type="button" className="btn btn-sm" disabled={busy === it.item_id} onClick={() => saveItem(it)}>Save</button>}</td></tr>); })}</tbody></table>
      </div>
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
