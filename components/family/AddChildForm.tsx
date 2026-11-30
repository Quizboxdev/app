"use client";

import { FormEvent, useState } from "react";
import { addChild, type ChildLink } from "@/lib/api/family";
import { useGrades } from "@/components/family/useGrades";
import { NAME_PATTERN } from "@/lib/managed/names";

// "Add child": the parent creates a student account for their child. No public sign-up: the child gets a single-use link to choose a password.
export default function AddChildForm({ onAdded, onCancel }: { onAdded: (link: ChildLink, name: string) => void; onCancel: () => void }) {
  const { grades, levels, ready } = useGrades();
  const [first, setFirst] = useState(""), [last, setLast] = useState(""), [display, setDisplay] = useState(""), [age, setAge] = useState(""), [level, setLevel] = useState(""), [grade, setGrade] = useState(""), [school, setSchool] = useState("");
  const [agree, setAgree] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const shown = grades.filter((g) => !level || g.level === level);
  const cleanFirst = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
  const cleanLast = last.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
  const firstBad = cleanFirst.length > 0 && !NAME_PATTERN.test(cleanFirst);
  const lastBad = cleanLast.length > 0 && !NAME_PATTERN.test(cleanLast);
  const missing: string[] = [];
  if (!cleanFirst) missing.push("first name");
  if (!age) missing.push("age");
  if (!grade) missing.push("class");
  if (!agree) missing.push("parent confirmation checkbox");

  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setError("");
    try { const r = await addChild({ firstName: first, lastName: last, displayName: display, age: Number(age), gradeCode: grade, school }); onAdded(r, display.trim() || first.trim()); }
    catch (cause) { setError((cause as Error).message); }
    setBusy(false);
  }
  return (
    <form className="qb-card qb-form" onSubmit={submit} aria-labelledby="add-child-title" style={{ display: "grid", gap: 12 }}>
      <h2 id="add-child-title" style={{ margin: 0 }}>Add a child</h2>
      <p className="qb-muted" style={{ margin: 0 }}>We make a QuizBox student account for your child. They do not need to sign up: you send them a link and they choose their own password.</p>
      <div className="qb-grid cols-2">
        <div className="qb-field"><label htmlFor="ac-first">First name</label><input id="ac-first" style={{ minHeight: 44 }} value={first} onChange={(e) => setFirst(e.target.value)} required maxLength={40} autoComplete="off" />{firstBad && <span className="qb-error qb-small">Use at least 2 letters (letters, spaces, hyphens or apostrophes only).</span>}</div>
        <div className="qb-field"><label htmlFor="ac-last">Last name</label><input id="ac-last" style={{ minHeight: 44 }} value={last} onChange={(e) => setLast(e.target.value)} maxLength={40} autoComplete="off" />{lastBad && <span className="qb-error qb-small">Letters, spaces, hyphens or apostrophes only.</span>}</div>
        <div className="qb-field"><label htmlFor="ac-display">Display name (optional)</label><input id="ac-display" style={{ minHeight: 44 }} value={display} onChange={(e) => setDisplay(e.target.value)} maxLength={40} placeholder="What other people see" /></div>
        <div className="qb-field"><label htmlFor="ac-age">Age</label><input id="ac-age" style={{ minHeight: 44 }} inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value.replace(/\D/g, "").slice(0, 2))} required /></div>
        <div className="qb-field"><label htmlFor="ac-level">Education level</label>
          <select id="ac-level" style={{ minHeight: 44 }} value={level} onChange={(e) => { setLevel(e.target.value); setGrade(""); }}><option value="">All levels</option>{levels.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></div>
        <div className="qb-field"><label htmlFor="ac-grade">Class</label>
          <select id="ac-grade" style={{ minHeight: 44 }} value={grade} onChange={(e) => setGrade(e.target.value)} required><option value="">{ready ? "Choose their class" : "Loading classes…"}</option>{shown.map((g) => <option key={g.code} value={g.code}>{g.label}</option>)}</select>
          {ready && grades.length === 0 && <span className="qb-error qb-small">Classes could not be loaded for your country. Please refresh or check your country in Account.</span>}</div>
      </div>
      <div className="qb-field"><label htmlFor="ac-school">School (optional)</label><input id="ac-school" style={{ minHeight: 44 }} value={school} onChange={(e) => setSchool(e.target.value)} maxLength={200} autoComplete="off" /></div>
      <label className="qb-check" style={{ display: "flex", gap: 8, alignItems: "flex-start", minHeight: 44, cursor: "pointer" }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 4, width: 20, height: 20 }} />
        <span>I am this child&apos;s parent or guardian and I agree to set up their QuizBox account. Children under 13 get extra protection.</span></label>
      {missing.length > 0 && <p className="qb-muted qb-small" style={{ margin: 0 }}>Still needed: {missing.join(", ")}.</p>}
      {error && <div role="alert" className="qb-error">{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="qb-btn" style={{ minHeight: 44 }} type="submit" disabled={busy || !agree || !first.trim() || !age || !grade || firstBad || lastBad}>{busy ? "Adding…" : "Add child"}</button>
        <button className="qb-btn secondary" style={{ minHeight: 44 }} type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
