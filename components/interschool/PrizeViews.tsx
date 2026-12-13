"use client";

import { useState } from "react";
import { Row, Table, askReason } from "./ui";
import { PRIZE_KIND, PRIZE_STATUS, day, phoneLooksRight, placeName, prizeText } from "@/lib/interschool/text";
import type { MyPrize, Prize, PrizeKind, PrizeRule } from "@/lib/interschool/types";

type Line = { kind: PrizeKind; amount: string; description: string };
const toLine = (r: PrizeRule): Line => ({ kind: r.kind, amount: r.amount_minor ? String(r.amount_minor / 100) : "", description: r.description });
export const toRules = (lines: Line[]): PrizeRule[] => lines.map((l, i) => ({ rank: i + 1, kind: l.kind, amount_minor: Math.round(Number(l.amount || 0) * 100), description: l.description.trim() }));
export const rulesComplete = (lines: Line[]) => lines.every((l) => (l.kind === "GOODS" ? l.description.trim().length > 0 : Number(l.amount) > 0));

// What each place wins, in every class level. Saved as a whole list; an empty list removes the prizes.
export function PrizeRulesForm({ rules, locked, busy, onSave }: { rules: PrizeRule[]; locked: string; busy: boolean; onSave: (rules: PrizeRule[]) => void }) {
  const [lines, setLines] = useState<Line[]>(() => [...rules].sort((a, b) => a.rank - b.rank).map(toLine));
  const set = (i: number, patch: Partial<Line>) => setLines((all) => all.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  if (locked) return (
    <div className="qb-card"><h2>Prizes</h2>
      {rules.length === 0 ? <p className="qb-muted">No prizes were set.</p> : <ul>{rules.map((r) => <li key={r.rank}>{placeName(r.rank)}: {prizeText(r)}</li>)}</ul>}
      <p className="qb-muted qb-small">{locked}</p></div>
  );
  return (
    <form className="qb-card" onSubmit={(e) => { e.preventDefault(); onSave(toRules(lines)); }}>
      <h2>Prizes</h2>
      <p className="qb-muted qb-small">Each class level gets this list. Set it before the competition finishes. Cash prizes work only after the QuizBox owner has allowed them; airtime and goods always work.</p>
      {lines.map((l, i) => (
        <fieldset key={i}>
          <legend>{placeName(i + 1)}</legend>
          <Row>
            <label className="qb-field">Kind<select value={l.kind} onChange={(e) => set(i, { kind: e.target.value as PrizeKind })}>{Object.entries(PRIZE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            {l.kind !== "GOODS" && <label className="qb-field">Amount (GHS)<input type="number" min={0.01} max={10000} step="0.01" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} required /></label>}
            <label className="qb-field">{l.kind === "GOODS" ? "What it is" : "Note (optional)"}<input value={l.description} maxLength={200} onChange={(e) => set(i, { description: e.target.value })} required={l.kind === "GOODS"} /></label>
            {i === lines.length - 1 && <button type="button" className="qb-link-btn" onClick={() => setLines((all) => all.slice(0, -1))}>Remove {placeName(i + 1)}</button>}
          </Row>
        </fieldset>))}
      <Row>
        {lines.length < 10 && <button type="button" className="qb-btn qb-btn-secondary" onClick={() => setLines((all) => [...all, { kind: "AIRTIME", amount: "", description: "" }])}>Add {placeName(lines.length + 1)}</button>}
        <button className="qb-btn" disabled={busy || !rulesComplete(lines)}>Save prizes</button>
      </Row>
    </form>
  );
}

export type PrizeActions = {
  verify: (id: string, note: string) => void; approve: (id: string) => void; paid: (id: string, reference: string) => void; hold: (id: string, hold: boolean, note: string) => void; cancel: (id: string, reason: string) => void;
};
const line = { display: "block" } as const;
const ask = (question: string, then: (answer: string) => void) => { const answer = askReason(question); if (answer) then(answer); };

// The winners of one competition. Administrators also see the payee details and the next step; organisers see names and status only.
export function WinnersTable({ prizes, admin, busy, actions }: { prizes: Prize[]; admin: boolean; busy: boolean; actions?: PrizeActions }) {
  if (prizes.length === 0) return <p className="qb-muted">No winners yet.</p>;
  return (
    <Table head={["Level", "Place", "Winner", "Prize", "Status", ...(admin ? ["Payee", ""] : [])]}>{prizes.map((p) => (
      <tr key={p.id}>
        <td>{p.division}</td><td>{placeName(p.rank)}</td><td>{p.winner}</td><td>{prizeText(p)}</td>
        <td><span>{PRIZE_STATUS[p.status] ?? p.status}
          {p.status === "HELD" && <span className="qb-muted qb-small" style={line}>{p.hold_reason === "GUARDIAN_REQUIRED" ? "Check with the guardian first" : p.hold_reason}</span>}
          {p.status === "VOID" && p.void_reason && <span className="qb-muted qb-small" style={line}>{p.void_reason}</span>}
          {p.payment_reference && <span className="qb-muted qb-small" style={line}>Ref {p.payment_reference}{p.paid_at ? `, ${day(p.paid_at)}` : ""}</span>}</span></td>
        {admin && <>
          <td>{p.payee_name ? <span>{p.payee_name}<span className="qb-small" style={line}>{p.payee_phone}</span>
            {p.name_match === false && <span className="qb-small" style={line} role="alert">Name differs from the profile</span>}
            {p.verify_note && <span className="qb-muted qb-small" style={line}>{p.verify_note}</span>}</span> : <span className="qb-muted">Not claimed</span>}</td>
          <td>{actions && <Row>
            {p.status === "CLAIMED" && <button type="button" className="qb-btn" disabled={busy} onClick={() => ask(p.name_match === false ? "The name differs from the profile. How did you confirm who receives it? (at least 15 characters)" : "How did you confirm who the winner is?", (n) => actions.verify(p.id, n))}>Verify</button>}
            {p.status === "VERIFIED" && <button type="button" className="qb-btn" disabled={busy} onClick={() => { if (window.confirm(`Approve ${prizeText(p)} for ${p.payee_name}?`)) actions.approve(p.id); }}>Approve</button>}
            {p.status === "APPROVED" && <button type="button" className="qb-btn" disabled={busy} onClick={() => ask("After you have paid or delivered it, enter the reference.", (r) => actions.paid(p.id, r))}>Record payment</button>}
            {p.status === "HELD" && <button type="button" className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => ask("Why can the hold be lifted?", (n) => actions.hold(p.id, false, n))}>Lift hold</button>}
            {(p.status === "AWAITING_CLAIM" || p.status === "CLAIMED" || p.status === "VERIFIED" || p.status === "APPROVED") && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => ask("Why is this prize on hold?", (n) => actions.hold(p.id, true, n))}>Hold</button>}
            {p.status !== "PAID" && p.status !== "VOID" && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => ask("Why is this prize cancelled? (at least 10 characters)", (r) => actions.cancel(p.id, r))}>Cancel prize</button>}
          </Row>}</td>
        </>}
      </tr>))}</Table>
  );
}

// The winner's own prize: what it is, where it has got to, and the claim form while it can still be changed.
export function MyPrizeCard({ prize, busy, onClaim }: { prize: MyPrize; busy: boolean; onClaim: (name: string, phone: string) => void }) {
  const [name, setName] = useState(prize.payee_name ?? ""), [phone, setPhone] = useState(prize.payee_phone ?? "");
  const open = prize.status === "AWAITING_CLAIM" || prize.status === "CLAIMED";
  return (
    <section className="qb-card">
      <h2>{prizeText(prize)}</h2>
      <p>{placeName(prize.rank)} in {prize.competition} ({prize.division})</p>
      <p><strong>{PRIZE_STATUS[prize.status] ?? prize.status}</strong>
        {prize.status === "HELD" && (prize.hold_reason === "GUARDIAN_REQUIRED" ? ": we need to check with your parent or guardian first." : ": we are checking something and will be in touch.")}
        {prize.status === "PAID" && <>. Reference {prize.payment_reference}{prize.paid_at ? `, ${day(prize.paid_at)}` : ""}.</>}</p>
      {open && (
        <form onSubmit={(e) => { e.preventDefault(); onClaim(name.trim(), phone.trim()); }}>
          <label className="qb-field">Full name of the person receiving it<input value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={120} autoComplete="name" required /></label>
          <label className="qb-field">Ghana mobile number<input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="024 412 3456" required /></label>
          {phone.length > 8 && !phoneLooksRight(phone) && <p className="qb-small" role="alert">Enter a Ghana mobile number, for example 024 412 3456.</p>}
          <p className="qb-muted qb-small">Only QuizBox administrators see this number. We never ask for your mobile money PIN or any password.</p>
          <p><button className="qb-btn" disabled={busy || name.trim().length < 3 || !phoneLooksRight(phone)}>{prize.status === "CLAIMED" ? "Correct my details" : "Claim my prize"}</button></p>
        </form>)}
    </section>
  );
}
