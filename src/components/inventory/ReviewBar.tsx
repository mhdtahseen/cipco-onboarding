"use client";
import { useState } from "react";
import { inr } from "@/lib/inventory";

export type Dupe = { id: string; vendor_name: string; bill_no: string; bill_date: string; bill_total: number; status: string };
const dupeLabel = (d: Dupe) => `${d.bill_no || "(no number)"} · ${new Date(d.bill_date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · ₹${inr(Number(d.bill_total))}${d.status === "recorded" ? " · recorded" : ""}`;

// What the reviewer (Operations or an Admin) does with an entry that is waiting: send it back with a message, or approve it. Only an Admin may also send an approved entry on to the JSL portal,
// or reject it for good (a duplicate, not our purchase): it is voided, never deleted, and was never in expenses.
// variant "card" sits beside the entries on a laptop; "bar" sticks to the bottom of a phone.
export default function ReviewBar({ variant, ready, readyMsg, admin, busy, amount, itemCount, openNotes, onReturn, onApprove, dupes = [], onReject }: { variant: "card" | "bar"; ready: boolean; readyMsg: string; admin: boolean; busy: boolean; amount: number; itemCount: number; openNotes: number; onReturn: (message: string) => Promise<void>; onApprove: (portal: boolean) => Promise<void>; dupes?: Dupe[]; onReject?: (why: "duplicate" | "not_ours" | "other", note: string, dupOf: string | null) => Promise<boolean> }) {
  const [panel, setPanel] = useState<"" | "return" | "approve" | "reject">(""); const [msg, setMsg] = useState("");
  const [why, setWhy] = useState<"duplicate" | "not_ours" | "other">(dupes.length ? "duplicate" : "not_ours"); const [dupOf, setDupOf] = useState(dupes[0]?.id ?? ""); const [rnote, setRnote] = useState("");
  const canReject = admin && !!onReject;
  const wrap = variant === "card" ? "card !p-3 space-y-3 hidden lg:block" : "lg:hidden sticky bottom-[var(--bottom-nav-h,0px)] z-10 -mx-3 px-3 py-2 border-t border-slate-200 bg-white/95 backdrop-blur space-y-2 rounded-b-xl";
  return (
    <section className={wrap} aria-label="Review">
      {variant === "card" && <h2 className="text-sm font-semibold">Review this entry</h2>}
      {panel === "return" && <div className="space-y-2">
        <label className="lbl" htmlFor={`ret-${variant}`}>Message for whoever entered it</label>
        <textarea id={`ret-${variant}`} className="inp !min-h-24" placeholder="What needs to be fixed. The corrections you marked go back with it." value={msg} onChange={(e) => setMsg(e.target.value)} />
        <div className="flex gap-2"><button className="btn btn-primary flex-1 justify-center" disabled={busy || !msg.trim()} onClick={async () => { await onReturn(msg.trim()); setMsg(""); setPanel(""); }}>Send back</button><button className="btn" onClick={() => setPanel("")}>Cancel</button></div></div>}
      {panel === "approve" && <div className="space-y-2">
        <p className="text-sm text-slate-600">Approving counts {itemCount} item{itemCount === 1 ? "" : "s"} as received{amount > 0 ? ` and adds ₹${inr(amount)} to the project's expenses` : ""}.{openNotes > 0 && <span className="text-amber-700"> {openNotes} correction{openNotes === 1 ? " is" : "s are"} still marked open.</span>}</p>
        <button className="btn btn-primary w-full justify-center" disabled={busy} onClick={async () => { await onApprove(false); setPanel(""); }}>Approve: keep as an inventory entry</button>
        {admin ? <button className="btn w-full justify-center" disabled={busy} onClick={async () => { await onApprove(true); setPanel(""); }}>Approve and also send to the JSL portal</button> : <p className="text-xs text-slate-500">Only an Admin can send an entry to the JSL portal.</p>}
        <button className="btn btn-sm" onClick={() => setPanel("")}>Cancel</button></div>}
      {panel === "reject" && <div className="space-y-2">
        <p className="text-sm text-slate-600">Rejecting closes this entry for good. It is kept, void, with your reason, and whoever submitted it is told. It was never in expenses.</p>
        <div role="radiogroup" aria-label="Why" className="flex flex-wrap gap-2">{([["duplicate", "Duplicate"], ["not_ours", "Not our purchase"], ["other", "Other"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={why === k} className={`chip ${why === k ? "chip-on" : ""}`} onClick={() => setWhy(k)}>{l}</button>)}</div>
        {why === "duplicate" && (dupes.length ? <div><label className="lbl" htmlFor={`dup-${variant}`}>Duplicate of</label><select id={`dup-${variant}`} className="inp" value={dupOf} onChange={(e) => setDupOf(e.target.value)}><option value="">Choose the bill…</option>{dupes.map((d) => <option key={d.id} value={d.id}>{dupeLabel(d)}</option>)}</select></div>
          : <p className="text-xs text-amber-700">No similar bill found on this project. Choose another reason and name the bill in the note.</p>)}
        <textarea className="inp !min-h-16" placeholder={why === "other" ? "The reason (needed)" : "A note (optional)"} value={rnote} onChange={(e) => setRnote(e.target.value)} />
        <div className="flex gap-2"><button className="btn btn-danger flex-1 justify-center" disabled={busy || (why === "duplicate" && !dupOf) || (why === "other" && !rnote.trim())} onClick={async () => { if (await onReject!(why, rnote.trim(), why === "duplicate" ? dupOf : null)) { setRnote(""); setPanel(""); } }}>Reject entry</button><button className="btn" onClick={() => setPanel("")}>Cancel</button></div></div>}
      {panel === "" && <>
        {!ready && <p className="text-xs text-amber-700">{readyMsg}</p>}
        <div className="flex gap-2"><button className="btn flex-1 justify-center" disabled={busy} onClick={() => setPanel("return")}>Send back</button><button className="btn btn-primary flex-1 justify-center" disabled={busy || !ready} onClick={() => setPanel("approve")}>Approve…</button></div>
        {canReject && <button className="btn btn-sm text-red-700 w-full justify-center" disabled={busy} onClick={() => { setWhy(dupes.length ? "duplicate" : "not_ours"); setDupOf(dupes[0]?.id ?? ""); setPanel("reject"); }}>Reject entry…{dupes.length ? " (looks like a duplicate)" : ""}</button>}</>}
    </section>
  );
}
