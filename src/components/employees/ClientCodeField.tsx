"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import type { Employee } from "@/lib/types";

// The client's own employee code for this person (2026-12-client-codes.sql), e.g. JSL's CIPCO017: printed on the client's registers and in the
// ImportEmployee sheet instead of our CIP-EMP number. Frozen once given. New ones are given when the ImportEmployee sheet is exported; one the client
// gave before the app can be typed in here by Admin or Operations.
export default function ClientCodeField({ emp }: { emp: Employee }) {
  const { staff } = useRole();
  const [client, setClient] = useState<{ id: string; name: string; prefix: string | null } | null>(null); const [code, setCode] = useState<string | null>(null);
  const [val, setVal] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [missing, setMissing] = useState(false);
  const load = useCallback(async () => {
    if (!emp.project_id) { setClient(null); return; } const sb = supabase();
    const { data: p } = await sb.from("projects").select("client_id").eq("id", emp.project_id).maybeSingle(); const cid = (p as { client_id: string | null } | null)?.client_id; if (!cid) { setClient(null); return; }
    const { data: c, error } = await sb.from("clients").select("id, name, short_name, emp_code_prefix").eq("id", cid).maybeSingle();
    if (error) { setMissing(true); return; } if (!c) { setClient(null); return; }
    const cc = c as { id: string; name: string; short_name?: string | null; emp_code_prefix: string | null }; setClient({ id: cc.id, name: cc.short_name || cc.name, prefix: cc.emp_code_prefix });
    const { data: k } = await sb.from("employee_client_codes").select("code").eq("employee_id", emp.id).eq("client_id", cid).maybeSingle(); setCode((k as { code: string } | null)?.code ?? null);
  }, [emp.id, emp.project_id]);
  useEffect(() => { load(); }, [load]);
  async function save() {
    setErr(""); if (!val.trim()) return; if (!confirm(`Save ${val.trim().toUpperCase()} as ${emp.full_name}'s ${client?.name} employee code? It cannot be changed afterwards.`)) return;
    setBusy(true); const { error } = await supabase().rpc("client_code_set", { p_employee: emp.id, p_code: val }); setBusy(false);
    if (error) setErr(error.message); else { setVal(""); load(); }
  }
  if (missing || !client || (!client.prefix && !code)) return null;
  return (
    <div className="card !py-3 mb-3 text-sm flex flex-wrap items-center gap-x-3 gap-y-2" data-client-code>
      <span className="lbl !mb-0">Client employee code ({client.name})</span>
      {code ? <><b className="tabular-nums">{code}</b><span className="text-xs text-slate-500">frozen · used on {client.name}&apos;s registers and the ImportEmployee sheet</span></>
        : staff ? <>
          <input className="inp !w-40 uppercase" placeholder={client.prefix ? `${client.prefix}0…` : "Code"} value={val} onChange={(e) => setVal(e.target.value)} />
          <button type="button" className="btn btn-sm" disabled={busy || !val.trim()} onClick={save}>Save</button>
          <span className="text-xs text-slate-500 basis-full">Not given yet. It is given automatically (the next number) when you export the ImportEmployee sheet for them. Type it here only if {client.name} already gave one.</span></>
        : <span className="text-slate-500">Not given yet</span>}
      {err && <p className="basis-full text-xs text-red-700">{err}</p>}
    </div>
  );
}
