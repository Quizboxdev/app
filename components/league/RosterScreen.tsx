"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice } from "@/components/interschool/ui";
import { ChangeCard, CountsCard, RosterTable } from "@/components/league/RosterCards";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { ACTIONS, callFor, EMPTY_CHANGE, planChange, runBatch, suggestLevel, type ChangeInput, type RosterAction } from "@/lib/league/roster";
import { batchSummary } from "@/lib/league/text";

// The Academic League roster for school staff: see every learner of a school, then enrol, promote, transfer or end enrolments for the ones ticked.
// The database checks who the person is, that the school is verified and that they are its staff; nothing here is decided in the browser.
const STORE_KEY = "qb-league-school";

export default function RosterScreen() {
  const [schools, setSchools] = useState<league.SchoolChoice[]>(), [schoolId, setSchoolId] = useState(""), [off, setOff] = useState(false), [loadError, setLoadError] = useState("");
  const [roster, setRoster] = useState<league.Roster>(), [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set()), [filter, setFilter] = useState(""), [query, setQuery] = useState("");
  const [action, setAction] = useState<RosterAction>("enrol"), [input, setInput] = useState<ChangeInput>(EMPTY_CHANGE), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [result, setResult] = useState(""), [problem, setProblem] = useState("");

  const fail = useCallback((e: unknown) => {
    if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true);
    else setLoadError(e instanceof Error ? e.message : "That did not work. Please try again.");
  }, []);

  useEffect(() => {
    league.mySchools().then((rows) => {
      let saved = ""; try { saved = sessionStorage.getItem(STORE_KEY) ?? ""; } catch { /* storage is optional */ }
      setSchools(rows); setSchoolId(rows.find((s) => s.id === saved)?.id ?? rows[0]?.id ?? "");
    }).catch((e) => { setSchools([]); fail(e); });
  }, [fail]);

  const load = useCallback(async (school: string, at: number) => {
    if (!school) return;
    try { setRoster(await league.schoolRoster(school, at)); setLoadError(""); } catch (e) { fail(e); }
  }, [fail]);

  useEffect(() => {
    setRoster(undefined); setOffset(0); setSelected(new Set()); setConfirmed(false); setResult(""); setProblem(""); setInput(EMPTY_CHANGE);
    if (schoolId) { try { sessionStorage.setItem(STORE_KEY, schoolId); } catch { /* storage is optional */ } }
    void load(schoolId, 0);
  }, [schoolId, load]);

  const rows = useMemo(() => (roster?.learners ?? []).filter((l) => (!filter || l.status === filter) && (!query.trim() || l.name.toLowerCase().includes(query.trim().toLowerCase()))), [roster, filter, query]);
  const picked = useMemo(() => (roster?.learners ?? []).filter((l) => selected.has(l.learner_user_id)), [roster, selected]);

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = (ids: string[], on: boolean) => setSelected((s) => { const n = new Set(s); for (const id of ids) { if (on) n.add(id); else n.delete(id); } return n; });
  const changeAction = (a: RosterAction) => { setAction(a); setConfirmed(false); setInput((i) => ({ ...EMPTY_CHANGE, on: i.on })); };
  const changeInput = (patch: Partial<ChangeInput>) => { setInput((i) => ({ ...i, ...patch })); setConfirmed(false); };
  const pick = (ids: string[], on: boolean) => { toggleAll(ids, on); setConfirmed(false); setResult(""); };

  // Picking learners who are all waiting for a level starts the form at the level most of them already have on their profile.
  useEffect(() => {
    if (action !== "enrol" || input.level) return;
    const s = suggestLevel(picked); if (s) setInput((i) => (i.level ? i : { ...i, level: s }));
  }, [picked, action, input.level]);

  const run = async () => {
    if (!roster) return;
    const { eligible } = planChange(action, picked, input, roster.levels);
    setBusy(true); setResult(""); setProblem("");
    const { done, failed } = await runBatch(eligible, callFor(action, roster.school.id, input));
    const text = batchSummary(ACTIONS[action].success, done, failed);
    if (failed.length) setProblem(text); else setResult(text);
    setSelected(new Set()); setConfirmed(false); setBusy(false);
    await load(roster.school.id, offset);
  };

  if (!schools) return <><Head title="Academic League roster" /><Loading error={loadError} /></>;
  if (off) return <><Head title="Academic League roster" /><div className="qb-card" role="status"><strong>The Academic League is not switched on yet.</strong> Nothing here can be used until QuizBox turns it on.</div></>;
  if (schools.length === 0) return <><Head title="Academic League roster" /><Notice error={loadError} /><div className="qb-empty"><strong>No school to manage</strong>Only verified teachers, school administrators and owners can manage a school’s League roster. If your school is not verified yet, ask a QuizBox administrator.</div></>;

  const hidden = roster ? Math.max(0, roster.counts.total - roster.learners.length) : 0;
  const lastPage = roster ? offset + league.ROSTER_PAGE >= roster.counts.total : true;
  const go = (at: number) => { setOffset(at); setSelected(new Set()); setConfirmed(false); void load(schoolId, at); };
  return (
    <>
      <Head title="Academic League roster" lead="Place each learner in a school, level and class so their results are counted in the right group. Nothing here is visible to learners yet." />
      <Notice error={loadError} done={result} />
      {problem && <div className="qb-card qb-error" role="alert">{problem}</div>}
      <section className="qb-card"><div className="qb-field"><label htmlFor="lg-school">School</label>
        <select id="lg-school" value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        {schools.some((s) => !s.is_staff) && <p className="qb-muted qb-small">As a QuizBox administrator you can open any school that is linked to a market. The setup page links schools: <Link className="qb-link" href="/admin/league">Academic League setup</Link>.</p>}
      </section>
      {!roster ? <Loading error={loadError} /> : (
        <>
          <CountsCard roster={roster} />
          <RosterTable roster={roster} rows={rows} selected={selected} filter={filter} query={query} hidden={hidden} onFilter={setFilter} onQuery={setQuery} onToggle={(id) => { toggle(id); setConfirmed(false); setResult(""); }} onToggleAll={pick} />
          {(offset > 0 || !lastPage) && <div style={{ display: "flex", gap: 8 }}><button type="button" className="qb-btn" disabled={offset === 0 || busy} onClick={() => go(Math.max(0, offset - league.ROSTER_PAGE))}>Previous learners</button><button type="button" className="qb-btn" disabled={lastPage || busy} onClick={() => go(offset + league.ROSTER_PAGE)}>Next learners</button></div>}
          <ChangeCard roster={roster} picked={picked} action={action} input={input} confirmed={confirmed} busy={busy} onAction={changeAction} onInput={changeInput} onConfirm={setConfirmed} onRun={() => void run()} />
        </>
      )}
    </>
  );
}
