"use client";

import Link from "next/link";
import type { TrophyCabinet, LeagueMilestones } from "@/lib/api/league";
import type { Notice } from "@/lib/api/platform";
import { bandFor, round, PROFICIENT, type InsightModel } from "@/lib/league/insights";
import { milestoneText } from "@/lib/league/milestones";
import { dateText, periodText, scopeText } from "@/lib/league/trophies";
import { ProtoBadge } from "@/components/league/design/ProtoBadge";

// The insights page as laid out in the supplied prototype (artboard "Parent"), used for a guardian and for the learner.
const pct = (v: number | null) => (v === null ? "—" : `${round(v)}%`);

function Trend({ points }: { points: InsightModel["trend"] }) {
  const y = (v: number) => 104 - (Math.max(40, Math.min(100, v)) - 40) * 1.6;
  const x = (i: number) => (points.length === 1 ? 200 : 45 + (i * 310) / (points.length - 1));
  return (
    <svg viewBox="0 0 400 140" width="100%" role="img" aria-label={`Overall mastery by term: ${points.map((p) => `${p.label} ${round(p.value)}`).join(", ")}`}>
      <line x1="10" y1="104" x2="390" y2="104" stroke="#C9D3E3" />
      <line x1="10" y1={y(PROFICIENT)} x2="390" y2={y(PROFICIENT)} stroke="#4A5468" strokeDasharray="5 4" />
      <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} fill="none" stroke="#1B64C2" strokeWidth="3" />
      {points.map((p, i) => <g key={p.label}><circle cx={x(i)} cy={y(p.value)} r="5" fill="#1B64C2" /><text x={x(i)} y={y(p.value) - 10} textAnchor="middle" fontSize="12" fontWeight="900" fill="#141B2B">{round(p.value)}</text><text x={x(i)} y="124" textAnchor="middle" fontSize="11" fill="#4A5468">{p.label}</text></g>)}
    </svg>
  );
}

export default function InsightsDesign({ mode, name, model, cabinet, progress, notices, preference, onPreference }: {
  mode: "learner" | "parent"; name: string; model: InsightModel; cabinet: TrophyCabinet | null; progress: LeagueMilestones | null;
  notices: Notice[] | null; preference: boolean | null; onPreference: (enabled: boolean) => void;
}) {
  const base = mode === "learner" ? "/student" : "/parent";
  const you = mode === "learner";
  const standing = (cabinet?.authorized ? cabinet.trophies : []).filter((t) => t.state === "ACTIVE" || t.state === "ARCHIVED");
  const next = progress?.authorized ? progress.next : null;
  const band = bandFor(model.qmi.value);
  return (
    <>
      <div className="lg-row">
        <section className="lg-panel">
          <h2>Overall mastery (QMI)</h2>
          <span className="lg-big">{model.qmi.value === null ? "—" : round(model.qmi.value)}</span>
          <span className="lg-chip" style={{ background: model.qmi.official ? "#CDEBDA" : "#FFF1D6", color: model.qmi.official ? "#0E5C38" : "#7A4E00", alignSelf: "flex-start" }}>{model.qmi.official ? "Official" : "Not official yet"}</span>
          <p style={{ margin: 0, fontSize: 16 }}>{model.qmi.value === null ? "There is not enough independent evidence yet for an official figure." : `${you ? "You are" : `${name} is`} in the “${band.label}” band. The proficiency line is ${PROFICIENT}.`}</p>
        </section>
        <section className="lg-panel">
          <h2>{you ? "Where you stand" : `Where ${name} stands`} among eligible QuizBox participants</h2>
          {standing.length === 0 ? <p style={{ margin: 0 }}>No confirmed ranking yet. Ranks appear after a term is finished and badges are issued.</p> : (
            <ul className="lg-facts">{standing.slice(0, 5).map((t) => <li key={t.id}><span>{scopeText(t.scope)} · {periodText(t.period)}</span><strong>{t.rank} of {t.eligible_cohort}</strong></li>)}</ul>
          )}
          <p className="lg-small">Ranks compare learners at the same level on comparable evidence. Cohort size is always shown.</p>
        </section>
        <section className="lg-panel">
          <h2>This term</h2>
          <ul className="lg-facts">
            <li><span>Questions answered</span><strong>{model.term.answered ?? "—"}</strong></li>
            <li><span>Different questions</span><strong>{model.term.unique ?? "—"}</strong></li>
            <li><span>Accuracy</span><strong>{pct(model.term.accuracy)}</strong></li>
            <li><span>Active days</span><strong>{model.term.activeDays ?? "—"}</strong></li>
          </ul>
          <button type="button" className="qb-btn lg-noprint" onClick={() => window.print()}>Print or download report</button>
        </section>
      </div>

      <section className="lg-panel">
        <h2>Subjects: strongest and needing attention</h2>
        {model.subjects.length === 0 ? <p style={{ margin: 0 }}>Subject mastery appears once there is enough counted work in a subject.</p> : (
          <ul className="lg-list">{model.subjects.map((s) => { const b = bandFor(s.mastery); return (
            <li key={s.title} data-subject-band={b.label}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
                <strong style={{ fontSize: 16 }}>{s.title}</strong>
                <span className="lg-chip" style={{ background: b.tint, color: b.ink }}>{s.mastery === null ? b.label : `${round(s.mastery)} · ${b.label}`}</span>
              </div>
              <div className="lg-bar" aria-hidden="true"><i style={{ width: `${s.mastery ?? 0}%`, background: b.fill }} /><b /></div>
              <p className="lg-small" style={{ marginTop: 6 }}>{s.counted === null ? "" : `${s.counted}${s.required ? ` of ${s.required}` : ""} questions counted. `}{s.accuracy === null ? "" : `Accuracy ${pct(s.accuracy)}.`}</p>
            </li>
          ); })}</ul>
        )}
        <p className="lg-small">The dark tick is the {PROFICIENT}% proficiency threshold. Practice accuracy is shown separately from mastery.</p>
      </section>

      {model.trend.length > 0 ? (
        <section className="lg-panel">
          <h2>Mastery by term</h2>
          <div style={{ maxWidth: 560 }}><Trend points={model.trend} /></div>
          <p className="lg-small">Dashed line: {PROFICIENT}% proficiency threshold. Points are official results of finished terms only.</p>
        </section>
      ) : null}

      <section className="lg-panel">
        <h2>What to focus on next</h2>
        {model.focus.length === 0 && !next ? <p style={{ margin: 0 }}>Nothing is below the proficiency line on the evidence so far.</p> : (
          <ul className="lg-cards">
            {model.focus.slice(0, 3).map((s) => { const b = bandFor(s.mastery); return (
              <li key={s.title}>
                <span className="lg-small">{s.title}</span>
                <span className="lg-chip" style={{ background: b.tint, color: b.ink, alignSelf: "flex-start" }}>{b.label}</span>
                <strong style={{ fontSize: 17 }}>Raise {s.title} to {PROFICIENT}</strong>
                <span>Observed: mastery {round(s.mastery!)}{s.counted === null ? "" : ` from ${s.counted} questions`}.</span>
                <span>Next step: {you ? <Link href="/practise">practise {s.title}</Link> : `encourage practice in ${s.title}`}.</span>
              </li>
            ); })}
            {next ? <li><span className="lg-small">Next milestone</span><strong style={{ fontSize: 17 }}>{milestoneText(next).title}</strong><span>{milestoneText(next).help}</span></li> : null}
          </ul>
        )}
      </section>

      <section className="lg-panel">
        <h2>Practice and competition</h2>
        {model.activity.length === 0 ? <p style={{ margin: 0 }}>No recorded activity for this term.</p> : (
          <table><thead><tr><th scope="col">Activity</th><th scope="col">Answered</th><th scope="col">Accuracy</th><th scope="col">Active days</th></tr></thead>
            <tbody>{model.activity.map((a) => <tr key={a.stream}><th scope="row">{a.stream}</th><td>{a.answered}</td><td>{pct(a.accuracy)}</td><td>{a.days}</td></tr>)}</tbody></table>
        )}
        <p className="lg-small">Practice shows effort. Mastery shows understanding. They are reported separately and never combined into one score.</p>
      </section>

      <section className="lg-darkbox">
        <h2>Q-Badges</h2>
        {standing.length === 0 ? <p style={{ margin: 0 }}>No badge yet.</p> : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 18 }}>{standing.slice(0, 6).map((t) => (
            <li key={t.id} style={{ width: 130, textAlign: "center", display: "grid", justifyItems: "center", gap: 4 }}>
              <ProtoBadge material={t.material} rank={t.rank} state="finalised" size={84} label={`${t.label}, rank ${t.rank} of ${t.eligible_cohort}`} />
              <strong style={{ fontSize: 14 }}>{t.label}</strong><span className="lg-badge-line">{scopeText(t.scope)}</span>
            </li>
          ))}</ul>
        )}
        <Link href={`${base}/trophies`}>Open the trophy cabinet</Link>
      </section>

      <section className="lg-panel">
        <h2>Academic passport</h2>
        <p style={{ margin: 0 }}>Levels, schools and the highest badge in each area, kept term after term.</p>
        <Link className="qb-btn qb-btn-secondary lg-btn" style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", textDecoration: "none" }} href={`${base}/passport`}>Open passport</Link>
      </section>

      {notices !== null ? (
        <section className="lg-panel lg-noprint" aria-labelledby="league-notices">
          <h2 id="league-notices">Notification centre</h2>
          {notices.length === 0 ? <p style={{ margin: 0 }}>No Academic League notices yet.</p> : (
            <ul className="lg-list lg-notes">{notices.slice(0, 8).map((n) => (
              <li key={n.id}><div><strong>{n.link ? <Link href={n.link}>{n.title}</Link> : n.title}</strong><div style={{ fontSize: 14 }}>{n.message}</div></div><span className="lg-small">{dateText(n.created_at)}</span></li>
            ))}</ul>
          )}
          {preference !== null ? <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={preference} onChange={(e) => onPreference(e.target.checked)} /> Send me achievement notices</label> : null}
        </section>
      ) : null}

      <p className="lg-small">🔒 {you ? "Only you, and a parent or guardian you allow, can see this." : "You can see only children linked to your verified guardian account."}</p>
    </>
  );
}
