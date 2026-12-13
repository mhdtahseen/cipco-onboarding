"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { usePerms } from "@/lib/perms";
import { openViewer } from "@/lib/viewer";
import { LETTER_DEFAULTS, type OfficialLetter } from "@/lib/officialLetters";
import { PageLoader } from "@/components/Loader";

// Official letters on the letterhead (2026-12-official-letters.sql): every letter written here, drafts and issued, newest first.
// A letter belongs to a project (numbered CIPCO/GEN/<project code>/<year>/0001) or to head office (…/HO/…); issued ones also show in the project's Documents.
type Row = Pick<OfficialLetter, "id" | "project_id" | "status" | "ref_no" | "issued_on" | "recipient" | "subject" | "created_at" | "updated_at" | "replaces" | "cancel_reason">;
type Proj = { id: string; name: string; status: string; code?: string | null };
const STATUS = { draft: ["Draft", "bg-amber-50 text-amber-800"], issued: ["Issued", "bg-green-50 text-green-800"], cancelled: ["Cancelled", "bg-slate-100 text-slate-600"] } as const;
const dmy = (d: string | null) => (d ? new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function Letters() {
  const router = useRouter(); const perms = usePerms(); const mayCreate = perms.can("letters", "create");
  const [rows, setRows] = useState<Row[] | null>(null); const [projects, setProjects] = useState<Proj[]>([]); const [err, setErr] = useState("");
  const [proj, setProj] = useState(""); const [status, setStatus] = useState<"" | Row["status"]>(""); const [q, setQ] = useState("");
  const [newFor, setNewFor] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const [l, p] = await Promise.all([
        sb.from("official_letters").select("id, project_id, status, ref_no, issued_on, recipient, subject, created_at, updated_at, replaces, cancel_reason").order("created_at", { ascending: false }),
        sb.from("projects").select("*").order("name"),
      ]);
      if (l.error) { setErr(/official_letters/.test(l.error.message) ? "Letters are not set up yet: the 2026-12-official-letters.sql migration has to be run first." : l.error.message); setRows([]); return; }
      setRows((l.data ?? []) as Row[]); setProjects(((p.data ?? []) as Proj[]));
    })();
  }, []);

  const name = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? "—" : "Head office");
  const shown = useMemo(() => (rows ?? []).filter((r) => (!proj || (proj === "HO" ? !r.project_id : r.project_id === proj)) && (!status || r.status === status)
    && (!q.trim() || [r.ref_no, r.recipient, r.subject, name(r.project_id)].join(" ").toLowerCase().includes(q.trim().toLowerCase()))), [rows, proj, status, q, projects]);   // eslint-disable-line react-hooks/exhaustive-deps
  const count = (s: Row["status"]) => (rows ?? []).filter((r) => r.status === s).length;

  async function create(projectId: string) {
    setBusy(true); setErr(""); const sb = supabase();
    // the signatory of my last letter, so it need not be typed every time
    const { data: u } = await sb.auth.getUser();
    const { data: last } = await sb.from("official_letters").select("signatory_name, signatory_title").eq("created_by", u.user?.id ?? "").order("created_at", { ascending: false }).limit(1);
    const sig = (last ?? [])[0] as { signatory_name: string; signatory_title: string } | undefined;
    const { data, error } = await sb.from("official_letters").insert({ project_id: projectId === "HO" ? null : projectId, ...LETTER_DEFAULTS, signatory_name: sig?.signatory_name ?? "", signatory_title: sig?.signatory_title || LETTER_DEFAULTS.signatory_title }).select("id").single();
    setBusy(false); if (error) { setErr(error.message); return; }
    router.push(`/letters/${(data as { id: string }).id}`);
  }

  if (!rows) return <PageLoader />;
  const active = projects.filter((p) => p.status === "active");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto"><h1 className="text-xl font-bold">Letters</h1><p className="text-sm text-slate-500">Official letters on the letterhead, for a project or head office. Issued letters are numbered and kept here.</p></div>
        {mayCreate && newFor === null && <button className="btn btn-primary" onClick={() => setNewFor(active[0]?.id ?? "HO")}>+ New letter</button>}
      </div>
      {newFor !== null && <div className="card !py-3 flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem]"><label className="lbl">The letter is for</label>
          <select className="inp" value={newFor} onChange={(e) => setNewFor(e.target.value)}>{active.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ""}</option>)}<option value="HO">Head office (HO)</option></select></div>
        <button className="btn btn-primary" disabled={busy} onClick={() => create(newFor)}>{busy ? "Starting…" : "Start writing"}</button>
        <button className="btn" onClick={() => setNewFor(null)}>Cancel</button>
        {newFor !== "HO" && "code" in (projects[0] ?? {}) && !projects.find((p) => p.id === newFor)?.code && <p className="w-full text-xs text-amber-800">This project has no code yet. You can write the letter now; set the code on the project (Edit) before issuing it.</p>}
      </div>}
      {err && <p className="warn" role="alert">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input className="inp md:!w-72" placeholder="Search ref, to, subject…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search letters" />
        <select className="inp !w-auto" aria-label="Filter by project" value={proj} onChange={(e) => setProj(e.target.value)}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="HO">Head office</option></select>
        {(["draft", "issued", "cancelled"] as const).map((s) => <button key={s} className={`chip ${status === s ? "chip-on" : ""}`} aria-pressed={status === s} onClick={() => setStatus(status === s ? "" : s)}>{STATUS[s][0]} <span className="text-slate-500">{count(s)}</span></button>)}
      </div>
      {!shown.length ? <div className="card text-sm text-slate-500">{rows.length ? "No letters match." : mayCreate ? "No letters yet. Start one with + New letter." : "No letters yet."}</div> :
        <div className="card !p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500 border-b border-slate-200"><tr><th className="p-3 font-medium">Ref. no.</th><th className="p-3 font-medium">Date</th><th className="p-3 font-medium">To</th><th className="p-3 font-medium">Subject</th><th className="p-3 font-medium">Project</th><th className="p-3 font-medium">Status</th><th className="p-3"></th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50 cursor-pointer" onClick={() => router.push(`/letters/${r.id}`)}>
                <td className="p-3 whitespace-nowrap font-medium">{r.ref_no ?? <span className="text-slate-400 font-normal">Not issued</span>}</td>
                <td className="p-3 whitespace-nowrap">{r.issued_on ? dmy(r.issued_on) : <span className="text-slate-400">edited {dmy(r.updated_at)}</span>}</td>
                <td className="p-3 max-w-[16rem] truncate">{r.recipient.split("\n")[0] || <span className="text-slate-400">—</span>}</td>
                <td className="p-3 max-w-[22rem]"><Link href={`/letters/${r.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{r.subject || <span className="text-slate-400">No subject yet</span>}</Link></td>
                <td className="p-3 whitespace-nowrap">{name(r.project_id)}</td>
                <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
                <td className="p-3 text-right">{r.status !== "draft" && <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); openViewer({ src: `/api/official-letters/${r.id}/pdf`, name: r.ref_no ?? "Letter", kind: "pdf" }); }}>PDF</button>}</td>
              </tr>))}</tbody>
          </table>
        </div>}
    </div>);
}
