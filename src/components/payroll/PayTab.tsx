"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { creditWindow, monthName } from "@/lib/payroll";
import type { usePayroll } from "@/lib/payrollData";
import BankLetter from "./BankLetter";
import { bankFor } from "@/lib/payee";

type P = ReturnType<typeof usePayroll>;
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

// Who to pay and how much, after the payroll is approved. Bank transfers go out as a CSV; UPI payments open the UPI app pre-filled.
export default function PayTab({ P, ym, today }: { P: P; ym: string; today: string }) {
  const { admin } = useRole();   // the bank transfer letter stays with an Admin
  const d = P.d!; const run = d.run; const win = creditWindow(ym);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [form, setForm] = useState<{ id: string; amount: string; paid_on: string; reference: string } | null>(null); const [busy, setBusy] = useState(false);
  const note = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 5000); };
  // whose account a salary can be paid into: everyone onboarded, on any project or at head office (29 Dec 2026; it used to be this project's people only)
  type PoolEmp = { id: string; full_name: string; bank_name: string | null; bank_branch: string | null; account_no: string | null; ifsc: string | null; pay_to_employee_id: string | null; project_id: string | null };
  const [pool, setPool] = useState<PoolEmp[]>([]); const [projNames, setProjNames] = useState<Record<string, string>>({});
  const loadPool = async () => { const sb = supabase(); const [e, p] = await Promise.all([sb.from("employees").select("id, full_name, bank_name, bank_branch, account_no, ifsc, pay_to_employee_id, project_id").eq("stage", "onboarded"), sb.from("projects").select("id, name")]);
    setPool(e.error ? [] : ((e.data || []) as PoolEmp[])); setProjNames(Object.fromEntries(((p.data || []) as { id: string; name: string }[]).map((x) => [x.id, x.name]))); };
  useEffect(() => { loadPool(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => d.lines.map((l) => { const paid = d.payments.filter((p) => p.line_id === l.id && !p.voided_at).reduce((s, p) => s + p.amount, 0); const left = Math.max(0, l.net - paid); const status = l.held ? "On hold" : l.net <= 0 ? "Nothing to pay" : left <= 0 ? "Paid" : paid > 0 ? "Part paid" : "Unpaid"; return { l, paid, left, status, name: (l.snapshot.name as string) ?? "", snap: l.snapshot as Record<string, any> }; }).sort((a, b) => a.name.localeCompare(b.name)), [d]);
  const due = rows.filter((r) => r.left > 0 && !r.l.held && r.l.net > 0); const overdue = today > win.to && due.length > 0;
  if (!run || run.status !== "approved") return <p className="card text-sm text-slate-500">Approve the payroll on the Payroll run tab first. Then this page lists whom to pay and how much.</p>;
  const label = `Salary ${monthName(ym)}`;
  const everyone = [...(d.emps as any[]), ...pool.filter((x) => !d.emps.some((e) => e.id === x.id))];   // the receiving account may belong to someone on another project or at head office
  const bankOf = (r: (typeof rows)[number]) => bankFor(r.l.employee_id, r.snap, everyone);   // the account the salary goes to: their own, or the one they are linked to
  const [linkFor, setLinkFor] = useState<{ id: string; to: string } | null>(null);
  async function saveLink(employeeId: string, to: string | null) { setErr(""); const { error } = await supabase().from("employees").update({ pay_to_employee_id: to }).eq("id", employeeId); if (error) { setErr(/pay_to_employee_id|schema cache/i.test(error.message) ? "This needs the SQL migration: run 2026-11-pay-to-account.sql in Supabase, then try again." : error.message); return; } setLinkFor(null); note(to ? "Saved: their salary now goes to that account ✓" : "Removed: they are paid into their own account ✓"); P.load(); loadPool(); }
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  function download(name: string, table: (string | number)[][]) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + table.map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" })); a.download = name; a.click(); }
  const bankCsv = () => download(`bank transfers ${ym}.csv`, [["Name", "Emp no.", "Account holder", "Bank", "Account no.", "IFSC", "Amount", "Narration"], ...due.filter((r) => r.l.pay_mode === "bank").map((r) => { const b = bankOf(r); return [r.name, r.snap.emp_no ?? "", b.holder, b.bank, b.account, b.ifsc, r.left, label]; })]);
  const upiCsv = () => download(`upi payments ${ym}.csv`, [["Name", "Emp no.", "UPI ID", "Amount", "Narration"], ...due.filter((r) => r.l.pay_mode === "upi").map((r) => [r.name, r.snap.emp_no ?? "", r.snap.upi_id ?? "", r.left, label])]);
  async function pay(lineId: string, amount: number, mode: string, paid_on: string, reference: string) { return supabase().from("payroll_payments").insert({ line_id: lineId, amount, mode, paid_on, reference }); }
  async function submit(r: (typeof rows)[number]) { if (!form) return; const amount = parseFloat(form.amount); if (!(amount > 0)) { setErr("Enter the amount."); return; } setBusy(true); setErr(""); const { error } = await pay(r.l.id, amount, r.l.pay_mode, form.paid_on, form.reference.trim()); setBusy(false); if (error) { setErr(error.message); return; } setForm(null); note(`Paid ${r.name} ₹${inr(amount)}. It is in the project's Salaries & wages expense ✓`); P.load(); }
  async function payAll(mode: "bank" | "upi") {
    const todo = due.filter((r) => r.l.pay_mode === mode); if (!todo.length) { note(`Nobody is left to pay by ${mode}.`); return; }
    const ref = prompt(`Record ${todo.length} ${mode} payment${todo.length > 1 ? "s" : ""} as paid today (₹${inr(todo.reduce((s, r) => s + r.left, 0))})?\nBatch reference / UTR (optional):`); if (ref === null) return; setBusy(true); setErr("");
    for (const r of todo) { const { error } = await pay(r.l.id, r.left, mode, today, ref.trim()); if (error) { setErr(`${r.name}: ${error.message}`); break; } }
    setBusy(false); note(`${mode === "bank" ? "Bank" : "UPI"} payments recorded ✓`); P.load();
  }
  async function hold(r: (typeof rows)[number]) { const reason = r.l.held ? "" : prompt(`Put ${r.name}'s pay on hold. Reason:`); if (reason === null) return; const { error } = await supabase().from("payroll_lines").update({ held: !r.l.held, hold_reason: reason ?? "" }).eq("id", r.l.id); if (error) { setErr(error.message); return; } P.load(); }
  async function voidPay(id: string) { if (!confirm("Void this payment? It stays in the list, marked void, and the project's salary expense goes down by that amount.")) return; const { error } = await supabase().from("payroll_payments").update({ voided_at: new Date().toISOString() }).eq("id", id); if (error) { setErr(error.message); return; } note("Voided ✓"); P.load(); }
  const upiLink = (r: (typeof rows)[number]) => `upi://pay?pa=${encodeURIComponent(r.snap.upi_id ?? "")}&pn=${encodeURIComponent(r.name)}&am=${r.left}&cu=INR&tn=${encodeURIComponent(label)}`;
  const nameOf = (id: string) => rows.find((r) => r.l.employee_id === id)?.name ?? d.names[id] ?? "?";
  const pill = (s: string) => <span className={`rounded-full px-2 py-0.5 text-[11px] ${s === "Paid" ? "bg-emerald-50 text-emerald-700" : s === "On hold" ? "bg-rose-50 text-rose-700" : s === "Part paid" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{s}</span>;
  const totals = rows.reduce((a, r) => ({ net: a.net + r.l.net, paid: a.paid + r.paid }), { net: 0, paid: 0 });

  // the same pieces for the desktop table and the phone cards
  type R = (typeof rows)[number];
  const payeeNode = (r: R) => <>{r.l.pay_mode === "upi" ? (r.snap.upi_id || <span className="text-rose-700">UPI ID missing</span>) : r.l.pay_mode === "bank" ? (() => { const b = bankOf(r); return <>{b.account ? `${b.bank} · ${b.account} · ${b.ifsc}` : <span className="text-rose-700">bank details missing</span>}{b.via && <div className="text-[11px] text-blue-700">paid into {b.via}'s account</div>}{!r.l.held && <button className="block text-[11px] text-slate-500 underline" onClick={() => setLinkFor({ id: r.l.id, to: (d.emps.find((e) => e.id === r.l.employee_id) as any)?.pay_to_employee_id ?? "" })}>{b.via ? "change account" : "pay into another person's account"}</button>}</>; })() : "cash"}</>;
  const actionsNode = (r: R) => <>{r.left > 0 && !r.l.held && <button className="btn !py-0.5 !px-2 !text-xs" onClick={() => setForm({ id: r.l.id, amount: String(r.left), paid_on: today, reference: "" })}>Pay</button>}
              {r.left > 0 && !r.l.held && r.l.pay_mode === "upi" && r.snap.upi_id && <a className="text-xs text-blue-700 underline" href={upiLink(r)}>UPI app</a>}
              <button className="text-xs text-slate-500 underline" onClick={() => hold(r)}>{r.l.held ? "Release" : "Hold"}</button>{r.snap && <a className="text-xs text-blue-700 underline" href={`/api/payslips/${r.l.id}`} target="_blank">Slip</a>}</>;
  const linkForm = (r: R) => linkFor && <><div className="flex flex-wrap items-end gap-2"><div><label className="lbl">Pay {r.name}'s salary into the account of</label><select className="inp !w-64" value={linkFor.to} onChange={(e) => setLinkFor({ ...linkFor, to: e.target.value })}><option value="">Their own account</option>{(() => {
        // everyone onboarded except the person and anyone who is themselves paid into another account; this project first, then head office, then other projects
        const here = new Set(d.emps.map((e) => e.id)); const can = everyone.filter((e: any) => e.id !== r.l.employee_id && !e.pay_to_employee_id).sort((a: any, b: any) => a.full_name.localeCompare(b.full_name));
        const groups: [string, any[]][] = [["This project", can.filter((e: any) => here.has(e.id))], ["Head office", can.filter((e: any) => !here.has(e.id) && !e.project_id)]];
        const other = can.filter((e: any) => !here.has(e.id) && e.project_id); [...new Set(other.map((e: any) => e.project_id as string))].forEach((pid) => groups.push([projNames[pid] || "Another project", other.filter((e: any) => e.project_id === pid)]));
        return groups.filter(([, list]) => list.length).map(([label, list]) => <optgroup key={label} label={label}>{list.map((e: any) => <option key={e.id} value={e.id}>{e.full_name}{e.account_no ? "" : " (no bank account on record)"}</option>)}</optgroup>); })()}</select></div><button className="btn btn-primary" onClick={() => saveLink(r.l.employee_id, linkFor.to || null)}>Save</button><button className="btn" onClick={() => setLinkFor(null)}>Cancel</button></div><p className="text-xs text-slate-500 mt-1">For example, a brother's salary into the other brother's account. It applies to the bank letter, the transfer CSV and Payments due, including payroll that is already approved. The bank letter then shows one line for that account under the account holder's name.</p></>;
  const payForm = (r: R) => form && <><div className="flex flex-wrap gap-2 items-end"><input className="inp !w-32" inputMode="decimal" aria-label="Payment amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /><input className="inp !w-40" type="date" aria-label="Paid on" value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} /><input className="inp !w-48" placeholder="Reference / UTR" aria-label="Payment reference" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /><button className="btn btn-primary" disabled={busy} onClick={() => submit(r)}>Record payment</button><button className="btn" onClick={() => setForm(null)}>Cancel</button></div></>;
  return (
    <div className="space-y-4" data-pay>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-center">{[["Net to pay", totals.net], ["Paid", totals.paid], ["Still to pay", Math.max(0, totals.net - totals.paid)]].map(([l, n]) => <div key={l as string} className="rounded-2xl bg-white border border-slate-200/80 p-3"><div className="text-xs text-slate-400">{l}</div><div className="text-base sm:text-lg font-medium tabular-nums break-words">₹{inr(n as number)}</div></div>)}</div>
      <p className={`text-sm rounded-xl px-3 py-2 ${overdue ? "bg-rose-50 text-rose-800" : "bg-slate-50 text-slate-600"}`} data-window>{overdue ? <><b>{due.length}</b> {due.length === 1 ? "person is" : "people are"} still unpaid after the credit window.</> : <>Salary is credited between {win.from.slice(8)} and {win.to.slice(8)} {new Date(`${win.from}T00:00:00`).toLocaleDateString("en-IN", { month: "long" })}.</>}</p>
      {err && <p className="warn">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}
      <p className="text-xs"><a className="text-blue-700 underline" href="/expenses?tab=due">Everything due across all projects: Expenses, Due tab →</a></p>
      <div className="flex flex-wrap gap-2"><button className="btn" onClick={bankCsv} disabled={!due.some((r) => r.l.pay_mode === "bank")}>⬇ Bank transfer CSV</button><button className="btn" onClick={upiCsv} disabled={!due.some((r) => r.l.pay_mode === "upi")}>⬇ UPI list CSV</button>
      {admin && <BankLetter runId={run.id} ym={ym} rows={due.filter((r) => r.l.pay_mode === "bank").map((r) => { const b = bankOf(r); return { id: r.l.id, name: r.name, left: r.left, account: b.account, ifsc: b.ifsc, bank: b.bank }; })} />}
        <button className="btn btn-primary" disabled={busy || !due.some((r) => r.l.pay_mode === "bank")} onClick={() => payAll("bank")}>Mark all bank paid</button><button className="btn btn-primary" disabled={busy || !due.some((r) => r.l.pay_mode === "upi")} onClick={() => payAll("upi")}>Mark all UPI paid</button></div>
      <ul className="md:hidden space-y-2" data-pay-cards>{rows.map((r) => <li key={r.l.id} className="card !p-3 space-y-2">
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><div className="font-medium">{r.name}</div><div className="text-xs text-slate-400">{r.snap.emp_no ? `${r.snap.emp_no} · ` : ""}<span className="capitalize">{r.l.pay_mode}</span></div></div>{pill(r.status)}</div>
        <div className="grid grid-cols-3 gap-2 text-center">{([["Net", r.l.net, ""], ["Paid", r.paid, "text-emerald-700"], ["Left", r.left, r.left > 0 ? "text-rose-700" : ""]] as const).map(([l, n, c]) => <div key={l} className="rounded-xl bg-slate-50 py-1.5"><div className="text-[11px] text-slate-500">{l}</div><div className={`text-sm font-medium tabular-nums ${c}`}>₹{inr(n)}</div></div>)}</div>
        <div className="text-xs text-slate-500 break-words">{payeeNode(r)}</div>
        {r.l.held && r.l.hold_reason && <div className="text-xs text-slate-500">On hold: {r.l.hold_reason}</div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{actionsNode(r)}</div>
        {linkFor?.id === r.l.id && <div className="rounded-lg bg-slate-50 p-2">{linkForm(r)}</div>}
        {form?.id === r.l.id && <div className="rounded-lg bg-slate-50 p-2">{payForm(r)}</div>}
      </li>)}</ul>
      <div className="hidden md:block card !p-0 overflow-x-auto"><table className="w-full text-sm min-w-[50rem]"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="text-left p-2.5">Employee</th><th className="text-left">Pay by</th><th className="text-left">Payee details</th><th className="text-right">Net</th><th className="text-right">Paid</th><th className="text-right">Left</th><th className="text-left pl-3">Status</th><th></th></tr></thead>
        <tbody className="divide-y divide-slate-100">{rows.map((r) => <>
          <tr key={r.l.id}><td className="p-2.5 font-medium">{r.name}<div className="text-xs font-normal text-slate-400">{r.snap.emp_no ?? ""}</div></td><td className="capitalize">{r.l.pay_mode}</td>
            <td className="text-xs text-slate-500">{payeeNode(r)}</td>
            <td className="text-right tabular-nums">₹{inr(r.l.net)}</td><td className="text-right tabular-nums">₹{inr(r.paid)}</td><td className="text-right tabular-nums">₹{inr(r.left)}</td><td className="pl-3">{pill(r.status)}{r.l.held && r.l.hold_reason && <div className="text-[11px] text-slate-400">{r.l.hold_reason}</div>}</td>
            <td className="text-right pr-2 whitespace-nowrap space-x-2">{actionsNode(r)}</td></tr>
          {linkFor?.id === r.l.id && <tr key={r.l.id + "l"} className="bg-slate-50"><td colSpan={8} className="p-2.5">{linkForm(r)}</td></tr>}
          {form?.id === r.l.id && <tr key={r.l.id + "f"} className="bg-slate-50"><td colSpan={8} className="p-2.5">{payForm(r)}</td></tr>}</>)}</tbody></table></div>
      <section className="card space-y-2"><h2 className="font-medium">Payments</h2><p className="text-xs text-slate-400">Every payment adds to one Salaries &amp; wages expense for this month on the project; voiding a payment lowers it. Payments are never edited; a wrong one is voided and entered again.</p>
        <ul className="divide-y divide-slate-100 text-sm" data-payments>{d.payments.map((p) => <li key={p.id} className={`py-2 flex flex-wrap items-center gap-x-3 ${p.voided_at ? "text-slate-400 line-through" : ""}`}><span className="tabular-nums w-24">{p.paid_on}</span><span className="w-40 truncate">{nameOf(p.employee_id)}</span><span className="tabular-nums w-24">₹{inr(p.amount)}</span><span className="text-xs uppercase w-12">{p.mode}</span><span className="text-xs text-slate-400 flex-1 truncate">{p.reference}</span>{p.voided_at ? <span className="text-xs">void</span> : <button className="text-xs text-red-700 underline" onClick={() => voidPay(p.id)}>Void</button>}</li>)}</ul>
        {!d.payments.length && <p className="text-sm text-slate-400">No payments recorded yet.</p>}</section>
    </div>
  );
}
