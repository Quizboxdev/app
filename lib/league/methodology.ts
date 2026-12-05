// The Academic League scoring methodology in plain words, written from a scoring policy version (plan 8.6: a human-readable methodology page, a policy identifier in every record).
// Pure: it only turns the parameters of one version into sentences. It decides nothing and scores nobody. The database applies the rules; a test checks that DEFAULT_PARAMETERS here is
// the same object the database uses when a policy leaves a setting out, so the words cannot drift from the numbers.

export type PolicyParameters = Record<string, unknown>;
export type MethodSubject = { title: string; weight: number; topics: number; quotaPerTopic: number | null; remainder: number | null };
export type MethodVersion = { versionNo: number; status: string; effectiveFrom: string | null; contentHash: string | null };
export type MethodologyInput = { parameters: PolicyParameters; subjects?: MethodSubject[]; version?: MethodVersion; levelLabels?: Record<string, string> };
export type MethodologySection = { id: string; title: string; paragraphs: string[]; items?: string[] };
export type Methodology = { title: string; intro: string; facts: Array<{ label: string; value: string }>; sections: MethodologySection[] };

// What the database fills in for any setting a policy leaves out (quizbox_league.policy_defaults()).
export const DEFAULT_PARAMETERS: PolicyParameters = {
  schema_version: 1, sample_cap: 50, coverage_threshold_pct: 100, time_floor_seconds: 1, time_cap_seconds: 300, score_decimals: 2,
  tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "SHARED_RANK"],
  counted_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }, { source: "MOCK", quality: "SELF_PACED" }, { source: "SPONSOR", quality: "COMPETITION" }],
  unknown_independence_before: null, accepted_enrolment_verification: ["VERIFIED"], repeat_rule: "FIRST_ELIGIBLE",
  practice_evidence: [{ source: "PRACTICE", quality: "SELF_PACED" }],
  competition_evidence: [{ source: "SPONSOR", quality: "COMPETITION" }, { source: "CHALLENGE", quality: "COMPETITION" }, { source: "INTERSCHOOL", quality: "COMPETITION" }],
};

const SOURCES: Record<string, string> = { ASSIGNMENT: "teacher assignments", MOCK: "mock exams", SPONSOR: "sponsored competitions", PRACTICE: "practice sessions", CHALLENGE: "daily challenges", INTERSCHOOL: "inter-school contests" };
const QUALITIES: Record<string, string> = { CONTROLLED: "taken under a teacher’s control", SELF_PACED: "done at the learner’s own pace", COMPETITION: "taken as a competition" };
const TIEBREAKS: Record<string, string> = { SCORE: "the higher score", MEAN_TIME: "the lower total time on the counted questions", COMPLETION_DATE: "the earlier date the counted set was completed", SHARED_RANK: "otherwise a shared rank" };
const VERIFICATION: Record<string, string> = { VERIFIED: "verified", UNVERIFIED: "not yet verified", PENDING: "waiting to be verified", SELF_DECLARED: "declared by the learner" };

const get = <T,>(p: PolicyParameters, key: string): T => (key in p ? p[key] : DEFAULT_PARAMETERS[key]) as T;
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const list = (words: string[]) => (words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const evidenceWords = (v: unknown) => (Array.isArray(v) ? v : []).map((e: { source?: string; quality?: string }) => `${SOURCES[String(e.source)] ?? String(e.source)} (${QUALITIES[String(e.quality)] ?? String(e.quality)})`);
const dateWords = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); };

// What this page cannot promise. Kept apart so it is easy to see and to change when a decision is made.
export const KNOWN_LIMITS: string[] = [
  "An answer with no stored time counts as zero seconds in the tie-break, so on an equal score a learner whose answers carry no times is ranked before a timed one. This has not been decided yet (risk R-35); no ranking is published until it is.",
  "A subject can only be official if the question bank holds enough different questions for every topic. The dry run shows where it cannot.",
  "The number of questions asked of each topic is worked out from the bank when a result is calculated; a stored result keeps the numbers it was worked out with.",
  "Nothing on this page is shown to a learner, teacher or parent. Publishing a methodology page to them is a later step.",
];

export function methodology(input: MethodologyInput): Methodology {
  const p = input.parameters ?? {};
  const cap = num(get(p, "sample_cap"), 50), threshold = num(get(p, "coverage_threshold_pct"), 100), floor = num(get(p, "time_floor_seconds"), 1), top = num(get(p, "time_cap_seconds"), 300), dec = num(get(p, "score_decimals"), 2);
  const levels = (Array.isArray(p.level_codes) ? p.level_codes : []).map((c) => input.levelLabels?.[String(c)] ?? String(c));
  const counted = evidenceWords(get(p, "counted_evidence")), practice = evidenceWords(get(p, "practice_evidence")), competition = evidenceWords(get(p, "competition_evidence"));
  const before = get<string | null>(p, "unknown_independence_before");
  const accepted = (get<string[]>(p, "accepted_enrolment_verification") ?? []).map((v) => VERIFICATION[v] ?? v);
  const order = (get<string[]>(p, "tiebreak_order") ?? []).map((k) => TIEBREAKS[k] ?? k);
  const subjects = input.subjects ?? [];
  const v = input.version;

  const facts = [
    ...(v ? [{ label: "Policy version", value: `Version ${v.versionNo}, ${v.status.toLowerCase()}` }] : []),
    ...(v?.effectiveFrom ? [{ label: "Applies from", value: dateWords(v.effectiveFrom) }] : []),
    ...(v?.contentHash ? [{ label: "Identifier (content hash)", value: v.contentHash }] : []),
    { label: "Sample size", value: `${plural(cap, "question")} in each subject` },
    { label: "Coverage needed", value: `${threshold}%` },
    { label: "Scores shown to", value: plural(dec, "decimal place") },
  ];

  const sections: MethodologySection[] = [
    { id: "what", title: "What the League measures",
      paragraphs: ["Each learner gets separate indices. They are never added together or blended into one number, because they answer different questions.",
        "The Mastery Index (QMI) is how well a learner does on the required subjects under controlled conditions. The Practice Index (QPI) and the Competition Index (QCI) use the same method on practice and competition answers. The Coverage Index (QCOI) is how much of the curriculum has been genuinely assessed. The Growth Index (QGI) is how much the Mastery Index moved between two terms."] },
    { id: "counts", title: "Which answers count",
      paragraphs: [`For the Mastery Index, answers from ${list(counted) || "no source"} count.`,
        `Practice Index answers come from ${list(practice) || "no source"}. Competition Index answers come from ${list(competition) || "no source"}.`,
        before ? `Answers marked as given with unknown help count only if they were given before ${dateWords(before)}. An answer given with help never counts.` : "An answer given with help never counts, and neither does one where it is not known whether the learner had help.",
        `The learner’s school enrolment on the day of the answer must be ${list(accepted) || "of an accepted kind"}${levels.length ? `, and the learner must have been at level ${list(levels)}` : ""}.`,
        "A learner’s answers to the same question, or to copies of it, count once: the first one given. A question left unanswered counts only if the learner never answered that question."],
      items: ["An answer flagged or excluded by an integrity review never counts.", "An answer to a question that is not in the question bank cannot be told apart from a repeat, so it does not count."] },
    { id: "sample", title: "The sample and the blueprint",
      paragraphs: [`In each required subject a learner is scored on up to ${plural(cap, "question")}, shared evenly between the subject’s topics and taken most recent first. When the questions do not divide evenly, the extra ones go to the topics with the most questions in the bank. The blueprint is the same for every learner and depends on the question bank, never on the learner.`,
        subjects.length ? "The required subjects are:" : "No required subjects are set yet."],
      items: subjects.map((s) => `${s.title}: ${s.weight}% of the score, ${plural(s.topics, "topic")}${s.quotaPerTopic != null ? `, ${s.quotaPerTopic} ${s.quotaPerTopic === 1 ? "question" : "questions"} each` : ""}${s.remainder ? `, and ${s.remainder} extra going to the topics with the most questions in the bank` : ""}.`) },
    { id: "mastery", title: "How subject mastery is worked out",
      paragraphs: ["Accuracy is the marks the learner earned divided by the marks available on the sample, as a percentage. Coverage is how many of the required questions the learner has actually answered.",
        `A subject is official only when coverage reaches ${threshold}%. Below that it is provisional: the accuracy is shown with how many questions it rests on, but no mastery figure is given. Missing evidence is never treated as a zero.`,
        `The Mastery Index adds each subject’s mastery times its weight. It is official only when every required subject is official and the weights add to 100, and it is rounded to ${plural(dec, "decimal place")}.`] },
    { id: "others", title: "The other indices",
      paragraphs: ["The Practice and Competition Indices use exactly the same method on their own answers. The Coverage Index is the weights times how much of each subject was assessed, so it rewards having been tested, not having seen the questions.",
        "The Growth Index is the Mastery Index of a later term minus that of an earlier term, in percentage points, under one policy version. It is refused, not estimated, when the two terms are the same, when the earlier one does not come first, or when the learner changed level or sat several levels; it is provisional when either term has no official Mastery Index."] },
    { id: "time", title: "Time and ties",
      paragraphs: [`The time on a question is the gap measured by the system, kept between ${plural(floor, "second")} and ${plural(top, "second")}. Time never changes a score; it only breaks ties.`,
        order.length ? `Learners with the same score are ordered by ${list(order)}.` : "No tie-break order is set."] },
    { id: "records", title: "Records and corrections",
      paragraphs: ["Only an approved policy version can produce a stored result, and every stored result names that version and its identifier. A stored result is never edited or deleted: a correction is a new revision with a reason, and the earlier one stays.",
        "A new policy version applies from its own start date and never silently changes an earlier ranking."] },
    { id: "limits", title: "What is not settled", paragraphs: ["These limits are known and are listed so nobody has to find them out later."], items: KNOWN_LIMITS },
  ];
  return { title: "How the Academic League scores", intro: "This page is written from the scoring policy itself. If the policy changes, this page changes with it.", facts, sections };
}

// The subjects of a policy dry run (public.league_policy_dry_run) as the page needs them.
export function subjectsFromDryRun(rows: unknown): MethodSubject[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r: Record<string, unknown>) => ({
    title: String(r.title ?? "Subject"), weight: num(Number(r.weight), 0), topics: num(Number(r.topics), 0),
    quotaPerTopic: r.quota_per_topic == null ? null : num(Number(r.quota_per_topic), 0), remainder: r.remainder == null ? null : num(Number(r.remainder), 0),
  }));
}
