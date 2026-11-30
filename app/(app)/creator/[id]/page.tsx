"use client";

import { Suspense, use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { allPassages, getCampaignForEdit, publishCampaign, setCampaignStatus, setQuestions } from "@/lib/api/challenges";
import { parseQuestionCsv } from "@/lib/challenges/csv";
import { placeQuestions, toCsvLine, type Unplaced } from "@/lib/challenges/quote-match";
import type { EditableQuestion, Passage, Prize, StageInfo } from "@/lib/challenges/types";
import StagesPanel from "@/components/challenges/StagesPanel";
import SourcePanel from "@/components/challenges/SourcePanel";
import PrizesPanel from "@/components/challenges/PrizesPanel";
import BrandPanel from "@/components/challenges/BrandPanel";
import DetailsPanel from "@/components/challenges/DetailsPanel";
import AnalyticsPanel from "@/components/challenges/AnalyticsPanel";
import AudiencePanel from "@/components/challenges/AudiencePanel";
import BankPicker from "@/components/challenges/BankPicker";
import ShareBar from "@/components/challenges/ShareBar";
import SeatsPanel from "@/components/challenges/SeatsPanel";
import { FORMATS, formatOf } from "@/lib/challenges/types";
import { humanize } from "@/lib/format";

// Edit one challenge. Questions can be typed in, pasted as CSV, or snapshotted from the QuizBox bank; they are locked once the challenge goes live. Title, description and closing time stay editable (Details tab).
const TABS = ["Questions", "Details", "Rounds", "People", "Share", "Source", "Prizes", "Look and feel", "Results"] as const;
type Tab = (typeof TABS)[number];

export default function CreatorEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [tab, setTab] = useState<Tab>("Questions");
  useEffect(() => { if (new URLSearchParams(window.location.search).has("topup")) setTab("People"); }, []);   // back from paying for Coins: show the seats again
  const [campaign, setCampaign] = useState<Record<string, any> | null>(null), [questions, setQ] = useState<EditableQuestion[]>([]), [stages, setStagesState] = useState<StageInfo[]>([]), [prizes, setPrizesState] = useState<Prize[]>([]), [attemptCount, setAttemptCount] = useState(0);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [csv, setCsv] = useState(""), [stage, setStage] = useState(1), [passage, setPassage] = useState<Passage | null>(null);
  const tabInit = useRef(false);
  const load = useCallback(() => getCampaignForEdit(id).then((r) => {
    setCampaign(r.campaign);
    setLimited(!!r.student_limited);
    setQ(r.questions);
    setStagesState(r.stages);
    setPrizesState(r.prizes);
    setAttemptCount(Number(r.attempt_count ?? 0));
    if (!tabInit.current) {
      tabInit.current = true;
      if (r.campaign?.status && r.campaign.status !== "DRAFT" && !new URLSearchParams(window.location.search).has("topup")) {
        setTab("Details");
      }
    }
  }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { void load(); }, [load]);
  const [limited, setLimited] = useState(false);          // a learner: approved curriculum questions only
  const draft = campaign?.status === "DRAFT";
  const fmt = FORMATS[formatOf(campaign?.format)], isComp = formatOf(campaign?.format) === "COMPETITION";
  const stageCount: number = campaign?.stage_count ?? 1;
  const needed = (g: number) => stages.find((s) => s.stage_no === g)?.question_count ?? campaign?.question_count ?? 0;
  const have = (g: number) => questions.filter((q) => (q.stage_no ?? 1) === g).length;
  const missing = Array.from({ length: stageCount }, (_, i) => i + 1).reduce((n, g) => n + Math.max(0, needed(g) - have(g)), 0);
  const onError = useCallback((m: string) => setError(m), []);
  // When questions have just been added (from the bank or pasted), bring the list into view: the "added" message is at the top of the page and the buttons are far below it.
  const listRef = useRef<HTMLDivElement>(null), seen = useRef<number | null>(null);
  useEffect(() => {
    if (!campaign) return;
    const before = seen.current; seen.current = questions.length;
    if (before === null || questions.length <= before) return;
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    listRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [campaign, questions.length]);

  async function run(work: () => Promise<string | void>) {
    setBusy(true); setError(""); setNotice("");
    try { const msg = await work(); if (msg) setNotice(msg); await load(); } catch (e: any) { setError(e.message); }
    setBusy(false);
  }
  // Pasted questions are matched to the passage their quote comes from (the chosen one first, then the whole book), and each quote is replaced by the book's own wording.
  // Lines that cannot be matched stay in the box with their line numbers; the rest are saved.
  const addFromCsv = () => run(async () => {
    const parsed = parseQuestionCsv(csv);
    if (parsed.errors.length) throw new Error(parsed.errors.slice(0, 3).join(" ") + (parsed.errors.length > 3 ? ` (${parsed.errors.length - 3} more)` : ""));
    const book = campaign?.category === "book";
    const passages = book || parsed.questions.some((q) => q.source_quote) ? await allPassages(id) : [];
    if (book && !passages.length) throw new Error("Load the book on the Source tab first: every question in a book challenge must quote it.");
    const { placed, unplaced } = placeQuestions(parsed.questions, parsed.lines, passages, passage, book);
    let saved = "";
    if (placed.length) { const r = await setQuestions(id, [...questions, ...placed.map((q) => ({ ...q, stage_no: stage }))]); saved = `${placed.length} question${placed.length === 1 ? "" : "s"} added (${r.count} in total).`; }
    setCsv(unplaced.map((u) => toCsvLine(u.question)).join("\n"));
    if (!unplaced.length) return saved;
    const where = (reason: Unplaced["reason"]) => unplaced.filter((u) => u.reason === reason).map((u) => u.line).join(", ");
    const notFound = where("NOT_FOUND"), noQuote = where("NO_QUOTE");
    throw new Error([saved, `${unplaced.length} question${unplaced.length === 1 ? " was" : "s were"} not added and ${unplaced.length === 1 ? "is" : "are"} back in the box.`,
      notFound && `Line ${notFound}: the quote is not in the book. Copy a sentence from the passage exactly, or ask the assistant to quote it word for word.`,
      noQuote && `Line ${noQuote}: add a quote from the book at the end of the line.`].filter(Boolean).join(" "));
  });
  const updateQ = (i: number, patch: Partial<EditableQuestion>) => setQ((qs) => qs.map((q, k) => (k === i ? { ...q, ...patch } : q)));

  if (!campaign) return <div className="qb-card" role="status">{error || "Loading…"}</div>;
  return (
    <>
      <div className="qb-page-head"><div><h1>{campaign.title}</h1><p>{humanize(campaign.status)}{campaign.visibility === "PRIVATE" ? ` · access code ${campaign.access_code}` : ""}{missing > 0 && draft ? ` · ${missing} more question${missing === 1 ? "" : "s"} needed` : ""}</p></div>
        <div><Link className="qb-link" href={isComp ? "/creator?format=competition" : "/creator"}>All {fmt.plural}</Link>{campaign.status !== "DRAFT" && <> · <Link className="qb-link" href={`${fmt.base}/${campaign.slug}`}>Public page</Link></>}</div></div>
      {campaign.moderation_state && campaign.moderation_state !== "OK" && <div className="qb-card qb-error" role="alert"><strong>{campaign.moderation_state === "TAKEN_DOWN" ? "This challenge was taken down." : "This challenge is hidden while reports are reviewed."}</strong>{campaign.moderation_note ? ` ${campaign.moderation_note}` : ""} Players cannot see it.</div>}
      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {notice && <div className="qb-card" role="status">{notice}</div>}

      <div className="qb-card qb-card-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {draft && <button className="qb-btn" disabled={busy || missing > 0} onClick={() => run(async () => { await publishCampaign(id); return `The ${fmt.noun} is live.`; })}>Publish</button>}
        {tab !== "Details" && !["COMPLETED", "ARCHIVED"].includes(campaign.status) && <button className="qb-btn qb-btn-secondary" type="button" onClick={() => setTab("Details")}>Edit details &amp; dates</button>}
        {campaign.status === "PAUSED" && <button className="qb-btn" disabled={busy} onClick={() => run(async () => { await publishCampaign(id); return `The ${fmt.noun} is live again.`; })}>Resume</button>}
        {campaign.status === "LIVE" && <button className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => run(async () => { await setCampaignStatus(id, "PAUSED"); })}>Pause</button>}
        {["LIVE", "PAUSED"].includes(campaign.status) && <button className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => { if (window.confirm(`End this ${fmt.noun}? Nobody can play it afterwards, and the leaderboard stays.`)) void run(async () => { await setCampaignStatus(id, "COMPLETED"); }); }}>End {fmt.noun}</button>}
        {["DRAFT", "COMPLETED", "PAUSED"].includes(campaign.status) && <button className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => { if (window.confirm(`Archive this ${fmt.noun}?`)) void run(async () => { await setCampaignStatus(id, "ARCHIVED"); }); }}>Archive</button>}
      </div>

      <div role="tablist" aria-label="Sections" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {TABS.filter((t) => (t !== "Rounds" || isComp || stageCount > 1) && !(limited && ["Source", "Prizes", "Look and feel"].includes(t))).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`qb-btn ${tab === t ? "" : "qb-btn-secondary"}`} onClick={() => setTab(t)}>{t}</button>)}
      </div>

      {tab === "Questions" && (
        <>
          {stageCount > 1 && <div className="qb-card"><strong>Rounds:</strong> {Array.from({ length: stageCount }, (_, i) => i + 1).map((g) => <span key={g} style={{ marginRight: 12 }}>Round {g}: {have(g)}/{needed(g)}</span>)}</div>}
          {draft && (
            <>
              <div className="qb-card qb-form">
                <h2>Add questions</h2>
                {stageCount > 1 && <label className="qb-field">Add to round<select value={stage} onChange={(e) => setStage(Number(e.target.value))}>{Array.from({ length: stageCount }, (_, i) => i + 1).map((g) => <option key={g} value={g}>Round {g}{stages.find((s) => s.stage_no === g) ? `: ${stages.find((s) => s.stage_no === g)!.title}` : ""}</option>)}</select></label>}
                <h3>From the QuizBox bank</h3>
                <p className="qb-muted">Approved questions are copied in at random, so later changes to the bank never alter your {fmt.noun}. Choose the class level, then the subjects, how many questions from each and, if you like, the topics. Only levels and subjects that have approved questions are listed. Add again to take more, even from another level.</p>
                <BankPicker campaignId={id} stage={stage} busy={busy} run={run} remaining={Math.max(0, needed(stage) - have(stage))} roundName={stageCount > 1 ? `Round ${stage}` : undefined} />
              </div>
              {limited ? <div className="qb-card" role="note"><strong>Curriculum questions only.</strong> As a learner you build your quiz from approved QuizBox questions, for your friends and classmates. It is shared by link or code and is not listed publicly.</div> : <div className="qb-card qb-form">
                <h3>Paste your own questions</h3>
                <p className="qb-muted">One question per line: question, option A, B, C, D, correct letter (A to D), explanation (optional){campaign.category === "book" ? ", source quote (word for word from the passage)" : ", source quote (optional)"}. Separate with commas or tabs; put a field in double quotes if it contains a comma. Two or three options also work.</p>
                {passage ? <p role="status"><strong>Looking first in passage {passage.position}</strong>{passage.heading ? ` (${passage.heading})` : ""}. <button className="qb-link-btn" onClick={() => setPassage(null)}>Clear</button></p> : null}
                {campaign.category === "book" && <p className="qb-muted">Each quote is found in your book automatically, even if the assistant changed punctuation or spacing. You can paste the assistant&apos;s answer exactly as it is.</p>}
                <textarea rows={6} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'What is 7 x 8?,54,56,58,64,B,7 x 8 = 56'} />
                <button className="qb-btn" disabled={busy || !csv.trim()} onClick={addFromCsv}>Add these questions</button>
              </div>}
            </>
          )}
          <div className="qb-card" ref={listRef} style={{ scrollMarginTop: 80 }}>
            <h2>Questions ({questions.length})</h2>
            {notice && <p className="qb-small" aria-hidden="true"><strong>✓ {notice}</strong></p>}
            {questions.length === 0 ? <p className="qb-muted">None yet.</p> : (
              <ol className="qb-list">{questions.map((q, i) => (
                <li key={q.id ?? i}>
                  {draft && !limited ? <input aria-label={`Question ${i + 1}`} style={{ width: "100%" }} value={q.question_text} onChange={(e) => updateQ(i, { question_text: e.target.value })} /> : <strong>{q.question_text}</strong>}
                  {stageCount > 1 && <span className="qb-muted qb-small"> · Round {q.stage_no ?? 1}</span>}
                  {q.source_quote && <span className="qb-muted qb-small"> · cites “{q.source_quote.length > 60 ? `${q.source_quote.slice(0, 60)}…` : q.source_quote}”</span>}
                  {draft && <button className="qb-link-btn" disabled={busy} onClick={() => run(async () => { await setQuestions(id, questions.filter((_, k) => k !== i)); })}>Remove</button>}
                  <ul className="qb-muted qb-small">{q.options.map((o, k) => <li key={k} style={k === q.correct_index ? { fontWeight: 700 } : undefined}>{String.fromCharCode(65 + k)}. {o}{k === q.correct_index ? " (correct)" : ""}</li>)}</ul>
                </li>))}</ol>
            )}
            {draft && questions.length > 0 && <button className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => run(async () => { await setQuestions(id, questions); return "Changes saved."; })}>Save changes to wording</button>}
            {draft && questions.length > 0 && <button className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => { if (window.confirm("Remove all questions?")) void run(async () => { await setQuestions(id, []); }); }}>Clear all</button>}
          </div>
        </>
      )}
      {tab === "Details" && <DetailsPanel id={id} campaign={campaign} attemptCount={attemptCount} onChanged={() => void load()} onError={onError} />}
      {tab === "People" && <Suspense fallback={<div className="qb-card"><p className="qb-muted">Loading…</p></div>}><SeatsPanel id={id} noun={fmt.noun} onError={onError} /></Suspense>}
      {tab === "Share" && <>
        {campaign.status === "LIVE" && campaign.visibility !== "PRIVATE" && !campaign.audience_class_id && !campaign.audience_institution_id
          ? <ShareBar slug={campaign.slug} title={campaign.title} format={campaign.format} />
          : campaign.status === "LIVE" && campaign.visibility === "PRIVATE" ? <ShareBar slug={campaign.slug} title={campaign.title} format={campaign.format} code={campaign.access_code} />
          : <div className="qb-card" role="note">{campaign.audience_class_id || campaign.audience_institution_id ? `This ${fmt.noun} is for one class or school, so there is no public link to share. Those people are told when you publish.` : `Sharing opens when the ${fmt.noun} is live.`}</div>}
        <AudiencePanel id={id} draft={!!draft} format={campaign.format} current={{ class: campaign.audience_class_id, institution: campaign.audience_institution_id }} onChanged={() => void load()} onError={onError} />
      </>}
      {tab === "Rounds" && <StagesPanel id={id} draft={!!draft} stages={stages} base={{ question_count: campaign.question_count, time_limit_seconds: campaign.time_limit_seconds }} onChanged={() => void load()} onError={onError} />}
      {tab === "Source" && <SourcePanel campaignId={id} reader={{ enabled: !!campaign.reader_enabled, closes: campaign.reader_closes === "START" ? "START" : "END" }} hasOpeningTime={!!campaign.starts_at} onChanged={() => void load()} picked={passage} onPick={(p) => { setPassage(p); if (p) setNotice("Passage selected. Go to the Questions tab to paste questions that cite it."); }} onError={onError} />}
      {tab === "Prizes" && <PrizesPanel id={id} status={campaign.status} finalized={!!campaign.finalized_at} prizes={prizes} onChanged={() => void load()} onError={onError} />}
      {tab === "Look and feel" && <BrandPanel id={id} brand={campaign.brand ?? {}} onChanged={() => void load()} onError={onError} />}
      {tab === "Results" && <AnalyticsPanel id={id} onError={onError} />}
    </>
  );
}
