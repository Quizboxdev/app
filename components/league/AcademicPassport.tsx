"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { academicPassport, passportActivity, passportGrowth, passportMastery, LeagueError, type AcademicPassport as Passport, type PassportBest, type PassportLevel, type PassportActivity, type PassportGrowth, type PassportMastery, type PassportMasteryPeriod } from "@/lib/api/league";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";
import { QBadge } from "@/components/league/QBadge";
import { dateText, periodText, rankText, scopeText } from "@/lib/league/trophies";
import { changeText, endReasonText, pctText, spanText, streamText, SUBJECT_STATUS_TEXT, verificationText } from "@/lib/league/passport";

export function LevelRow({ level }: { level: PassportLevel }) {
  return <li className="qb-card" data-level-current={level.current ? "yes" : "no"} style={{ display: "flex", gap: "1rem", alignItems: "center", listStyle: "none" }}>
    <div style={{ flex: 1, minWidth: 0 }}>
      <strong>Level {level.level_code}{level.section ? ` · ${level.section}` : ""}</strong>
      <div className="qb-muted">{level.school ?? "School not recorded"} · {spanText(level)}</div>
      <div className="qb-muted">{verificationText(level.verification)}{level.end_reason ? ` · ${endReasonText(level.end_reason)}` : ""}</div>
    </div>
    <QbPill tone={level.current ? "success" : "neutral"}>{level.current ? "Current" : "Past"}</QbPill>
  </li>;
}

export function BestRow({ best }: { best: PassportBest }) {
  return <li className="qb-card" style={{ display: "flex", gap: "1rem", alignItems: "center", listStyle: "none" }}>
    <QBadge material={best.material} rank={best.rank} size={48} label={`${scopeText(best.scope)} ${best.material.toLowerCase()} badge, ${rankText(best)}`} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <strong>{best.label}</strong>
      <div className="qb-muted">{scopeText(best.scope)} · {best.subject_code ?? "All subjects"} · Level {best.level_code}</div>
      <div className="qb-muted">{rankText(best)} · {periodText(best.period)}{dateText(best.awarded_at) ? ` · Awarded ${dateText(best.awarded_at)}` : ""}</div>
    </div>
  </li>;
}

/** Pure display of one passport reply. Used by both screens and by the tests. */
export function PassportView({ passport, who }: { passport: Passport; who: string }) {
  if (!passport.authorized) return <QbEmptyState title="This passport is not available to you" description="Only the learner, and a parent or guardian they have allowed to see progress, can open it." />;
  const c = passport.counts;
  const empty = passport.levels.length === 0 && passport.highest_by_scope.length === 0;
  if (empty) return <QbEmptyState title="Nothing in the passport yet" description={`${who} will see school levels and best badges here once they are enrolled and badges are issued.`} />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {c ? <div className="qb-grid cols-3" aria-label="Passport totals">
      <div className="qb-card"><span className="qb-muted">Levels recorded</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.enrolments}</strong></div>
      <div className="qb-card"><span className="qb-muted">Schools</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.schools}</strong></div>
      <div className="qb-card"><span className="qb-muted">Badges earned</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.finalized_badges}</strong></div>
    </div> : null}
    <section aria-labelledby="passport-levels">
      <h2 id="passport-levels" style={{ marginBottom: "0.2rem" }}>Levels and schools</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Newest first. Earlier levels stay on the record when a learner moves up or changes school.</p>
      {passport.levels.length === 0 ? <p className="qb-muted">No level has been recorded.</p> : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{passport.levels.map((l) => <LevelRow key={l.id} level={l} />)}</ul>}
    </section>
    <section aria-labelledby="passport-best">
      <h2 id="passport-best" style={{ marginBottom: "0.2rem" }}>Highest badge in each area</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Only confirmed badges count. Replaced or withdrawn ones are not used here.</p>
      {passport.highest_by_scope.length === 0 ? <p className="qb-muted">No confirmed badge yet.</p> : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{passport.highest_by_scope.map((b) => <BestRow key={b.scope} best={b} />)}</ul>}
    </section>
  </div>;
}

export function MasteryTerm({ term }: { term: PassportMasteryPeriod }) {
  return <li className="qb-card" style={{ listStyle: "none" }}>
    <div style={{ display: "flex", gap: "1rem", alignItems: "baseline", flexWrap: "wrap" }}>
      <strong>{periodText(term.period)}</strong>
      <span className="qb-muted">Overall mastery {pctText(term.qmi.value)}</span>
    </div>
    {term.subjects.length === 0 ? <p className="qb-muted">No subject detail was kept for this term.</p> : <ul style={{ display: "grid", gap: "0.4rem", padding: 0, margin: "0.6rem 0 0" }}>
      {term.subjects.map((s) => <li key={s.title} data-subject-status={s.status} style={{ listStyle: "none", display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "space-between" }}>
        <span><strong>{s.title}</strong> <span className="qb-muted">{s.counted_questions ?? "–"} of {s.required_questions ?? "–"} questions counted · coverage {pctText(s.coverage_pct)}</span></span>
        <span>{s.status === "OFFICIAL" ? `Mastery ${pctText(s.mastery)}` : <span className="qb-muted">{SUBJECT_STATUS_TEXT[s.status] ?? "Not stated"} · accuracy so far {pctText(s.accuracy_pct)}</span>}</span>
      </li>)}
    </ul>}
  </li>;
}

/** Pure display of the subject history. It shows what the database returned and works nothing out. */
export function MasteryView({ mastery }: { mastery: PassportMastery }) {
  return <section aria-labelledby="passport-mastery">
    <h2 id="passport-mastery" style={{ marginBottom: "0.2rem" }}>Subject history</h2>
    <p className="qb-muted" style={{ marginTop: 0 }}>Official results of finished terms, newest first. A term appears here only after QuizBox has confirmed its result.</p>
    {!mastery.authorized ? <p className="qb-muted">Subject history is not available to you.</p>
      : mastery.periods.length === 0 ? <p className="qb-muted">No finished term has an official result yet.</p>
      : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{mastery.periods.map((t) => <MasteryTerm key={`${t.period.academic_year}-${t.period.term}`} term={t} />)}</ul>}
  </section>;
}

/** Pure display of the activity record. It is a record of what was answered, not a score, and it works nothing out. */
export function ActivityView({ activity }: { activity: PassportActivity }) {
  return <section aria-labelledby="passport-activity">
    <h2 id="passport-activity" style={{ marginBottom: "0.2rem" }}>Practice and competition activity</h2>
    <p className="qb-muted" style={{ marginTop: 0 }}>How much was answered in each term. This is a record of activity, not a ranking score.</p>
    {!activity.authorized ? <p className="qb-muted">Activity is not available to you.</p>
      : activity.periods.length === 0 ? <p className="qb-muted">No activity has been recorded yet.</p>
      : <>
        {activity.counts ? <p className="qb-muted" aria-label="Activity totals">{activity.counts.answers} answers on {activity.counts.active_days} days in all.</p> : null}
        <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{activity.periods.map((p) => <li key={p.period ? `${p.period.academic_year}-${p.period.term}` : "none"} className="qb-card" style={{ listStyle: "none" }}>
          <strong>{periodText(p.period)}</strong>
          <ul style={{ display: "grid", gap: "0.3rem", padding: 0, margin: "0.5rem 0 0" }}>{p.streams.map((st) => <li key={st.stream} data-activity-stream={st.stream} style={{ listStyle: "none", display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "space-between" }}>
            <span><strong>{streamText(st.stream)}</strong> <span className="qb-muted">{st.active_days} {st.active_days === 1 ? "day" : "days"}</span></span>
            <span>{st.answered} answered · {st.correct} correct{st.unanswered > 0 ? ` · ${st.unanswered} skipped` : ""}{st.accuracy_pct !== null ? ` · ${pctText(st.accuracy_pct)}` : ""}</span>
          </li>)}</ul>
        </li>)}</ul>
      </>}
  </section>;
}

/** Pure display of the stored growth results. The change is shown as the database stored it; nothing is worked out here. */
export function GrowthView({ growth }: { growth: PassportGrowth }) {
  return <section aria-labelledby="passport-growth">
    <h2 id="passport-growth" style={{ marginBottom: "0.2rem" }}>Growth between terms</h2>
    <p className="qb-muted" style={{ marginTop: 0 }}>The change in official overall mastery from an earlier finished term to a later one, in percentage points. Shown only once QuizBox has confirmed it.</p>
    {!growth.authorized ? <p className="qb-muted">Growth is not available to you.</p>
      : growth.growth.length === 0 ? <p className="qb-muted">No growth result has been confirmed yet.</p>
      : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{growth.growth.map((g) => <li key={`${g.baseline_period.academic_year}-${g.baseline_period.term}-${g.period.academic_year}-${g.period.term}`} className="qb-card" data-growth-direction={g.change > 0 ? "up" : g.change < 0 ? "down" : "same"} style={{ listStyle: "none", display: "flex", gap: "1rem", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline" }}>
        <span><strong>{periodText(g.baseline_period)}</strong> to <strong>{periodText(g.period)}</strong><span className="qb-muted"> · {pctText(g.baseline_value)} to {pctText(g.current_value)}</span></span>
        <strong>{changeText(g.change)}</strong>
      </li>)}</ul>}
  </section>;
}

type Mode = "learner" | "parent";

export default function AcademicPassportScreen({ mode }: { mode: Mode }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [learnerId, setLearnerId] = useState("");
  const [passport, setPassport] = useState<Passport | null>(null);
  const [mastery, setMastery] = useState<PassportMastery | null>(null);
  const [masteryOn, setMasteryOn] = useState(false);
  const [masteryError, setMasteryError] = useState("");
  const masteryFlag = useRef(false);
  const [activity, setActivity] = useState<PassportActivity | null>(null);
  const [activityOn, setActivityOn] = useState(false);
  const [activityError, setActivityError] = useState("");
  const activityFlag = useRef(false);
  const [growth, setGrowth] = useState<PassportGrowth | null>(null);
  const [growthOn, setGrowthOn] = useState(false);
  const [growthError, setGrowthError] = useState("");
  const growthFlag = useRef(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (learner: string) => {
    setBusy(true); setError(""); setPassport(null); setMastery(null); setMasteryError(""); setActivity(null); setActivityError(""); setGrowth(null); setGrowthError("");
    // The subject history loads on its own: if it fails, the rest of the passport still shows.
    if (masteryFlag.current) passportMastery(learner).then(setMastery).catch((cause) => setMasteryError(cause instanceof Error ? cause.message : "We could not load the subject history."));
    if (activityFlag.current) passportActivity(learner).then(setActivity).catch((cause) => setActivityError(cause instanceof Error ? cause.message : "We could not load the activity."));
    if (growthFlag.current) passportGrowth(learner).then(setGrowth).catch((cause) => setGrowthError(cause instanceof Error ? cause.message : "We could not load the growth."));
    try { setPassport(await academicPassport(learner)); }
    catch (cause) { setError(cause instanceof LeagueError || cause instanceof Error ? cause.message : "We could not load the academic passport."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const flags = await loadFlags();
        if (!alive) return;
        if (flags.league_academic_passport_v1 !== true) { setOn(false); setBusy(false); return; }
        setOn(true); masteryFlag.current = flags.league_passport_mastery_v1 === true; setMasteryOn(masteryFlag.current); activityFlag.current = flags.league_passport_activity_v1 === true; setActivityOn(activityFlag.current); growthFlag.current = flags.league_passport_growth_v1 === true; setGrowthOn(growthFlag.current);
        if (mode === "learner") {
          const { data } = await getSupabaseBrowserClient().auth.getSession();
          const id = data.session?.user.id ?? "";
          if (!alive) return;
          if (!id) { setError("Please sign in again."); setBusy(false); return; }
          setLearnerId(id); await load(id);
        } else {
          const rows = (await listGuardianChildren()).filter((c) => c.can_view_progress);
          if (!alive) return;
          setChildren(rows);
          const first = rows[0]?.student_user_id ?? "";
          setLearnerId(first);
          if (first) await load(first); else setBusy(false);
        }
      } catch (cause) { if (alive) { setError(cause instanceof Error ? cause.message : "We could not load the academic passport."); setBusy(false); } }
    })();
    return () => { alive = false; };
  }, [mode, load]);

  const name = useMemo(() => mode === "learner" ? "You" : children.find((c) => c.student_user_id === learnerId)?.full_name ?? "The learner", [mode, children, learnerId]);

  if (on === false) return <div className="qb-card" role="status"><strong>The academic passport is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  if (busy && !passport) return <div className="qb-card" role="status">Loading the academic passport…</div>;
  if (error) return <div className="qb-card qb-error" role="alert"><strong>We could not load the academic passport</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => learnerId && void load(learnerId)}>Try again</button></div>;
  if (mode === "parent" && children.length === 0) return <QbEmptyState title="No linked learner has progress permission" description="Link a learner in Family workspace, then ask them to approve progress viewing." />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {mode === "parent" ? <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Learner</span><select className="qb-input" value={learnerId} onChange={(e) => { setLearnerId(e.target.value); void load(e.target.value); }}>{children.map((c) => <option key={c.student_user_id} value={c.student_user_id}>{c.full_name}</option>)}</select></label>
      <QbPill tone="info">Authorized progress view</QbPill>
    </div> : null}
    {passport ? <PassportView passport={passport} who={name} /> : null}
    {masteryOn && passport?.authorized ? (masteryError ? <p className="qb-muted" role="alert">We could not load the subject history. {masteryError}</p> : mastery ? <MasteryView mastery={mastery} /> : <p className="qb-muted" role="status">Loading the subject history…</p>) : null}
    {activityOn && passport?.authorized ? (activityError ? <p className="qb-muted" role="alert">We could not load the activity. {activityError}</p> : activity ? <ActivityView activity={activity} /> : <p className="qb-muted" role="status">Loading the activity…</p>) : null}
    {growthOn && passport?.authorized ? (growthError ? <p className="qb-muted" role="alert">We could not load the growth. {growthError}</p> : growth ? <GrowthView growth={growth} /> : <p className="qb-muted" role="status">Loading the growth…</p>) : null}
    <p className="qb-muted">This is part of the passport: school levels, best badges and, once switched on, subject history, activity and growth. Sharing comes later. Badge artwork is still a design preview.</p>
  </div>;
}
