import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_PARAMETERS, KNOWN_LIMITS, methodology, subjectsFromDryRun } from "./methodology";
import { LEAGUE_MESSAGES } from "./text";

let calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
let reply: { data: unknown; error: { message: string } | null } = { data: [], error: null };
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return reply; } }) }));
import * as api from "@/lib/api/league";

beforeEach(() => { calls = []; reply = { data: [], error: null }; });

const section = (m: ReturnType<typeof methodology>, id: string) => m.sections.find((s) => s.id === id)!;
const text = (m: ReturnType<typeof methodology>) => JSON.stringify(m);
const SUBJECTS = [{ title: "Mathematics", weight: 60, topics: 4, quotaPerTopic: 12, remainder: 2 }, { title: "English", weight: 40, topics: 3, quotaPerTopic: 16, remainder: 2 }];

describe("the methodology in plain words", () => {
  it("says what the settings are, using the defaults for a setting the policy leaves out", () => {
    const m = methodology({ parameters: {} });
    expect(m.facts).toContainEqual({ label: "Sample size", value: "50 questions in each subject" });
    expect(m.facts).toContainEqual({ label: "Coverage needed", value: "100%" });
    expect(m.facts).toContainEqual({ label: "Scores shown to", value: "2 decimal places" });
    expect(section(m, "counts").paragraphs.join(" ")).toContain("teacher assignments (taken under a teacher’s control), mock exams (done at the learner’s own pace) and sponsored competitions (taken as a competition)");
    expect(section(m, "time").paragraphs.join(" ")).toContain("between 1 second and 300 seconds");
    expect(section(m, "time").paragraphs.join(" ")).toContain("the higher score, the lower total time on the counted questions, the earlier date the counted set was completed and otherwise a shared rank");
  });

  it("follows the parameters it is given", () => {
    const m = methodology({ parameters: { sample_cap: 8, coverage_threshold_pct: 80, score_decimals: 1, time_floor_seconds: 2, time_cap_seconds: 120, level_codes: ["B7", "B8"], unknown_independence_before: "2026-09-01",
      counted_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }], accepted_enrolment_verification: ["VERIFIED", "PENDING"], tiebreak_order: ["SCORE", "COMPLETION_DATE", "MEAN_TIME", "SHARED_RANK"] }, levelLabels: { B7: "Basic 7" } });
    expect(m.facts).toContainEqual({ label: "Sample size", value: "8 questions in each subject" });
    expect(m.facts).toContainEqual({ label: "Scores shown to", value: "1 decimal place" });
    expect(section(m, "counts").paragraphs.join(" ")).toContain("count only if they were given before 1 September 2026");
    expect(section(m, "counts").paragraphs.join(" ")).toContain("verified and waiting to be verified");
    expect(section(m, "counts").paragraphs.join(" ")).toContain("Basic 7 and B8");
    expect(section(m, "mastery").paragraphs.join(" ")).toContain("coverage reaches 80%");
    expect(section(m, "time").paragraphs.join(" ")).toContain("between 2 seconds and 120 seconds");
    expect(section(m, "time").paragraphs.join(" ")).toMatch(/the higher score, the earlier date the counted set was completed, the lower total time/);
  });

  it("says that unknown help never counts when no cut-off date is set, and never says a learner was helped when it is not known", () => {
    expect(section(methodology({ parameters: {} }), "counts").paragraphs.join(" ")).toContain("neither does one where it is not known whether the learner had help");
  });

  it("lists the required subjects with their weights, topics and questions, and says when none are set", () => {
    const items = section(methodology({ parameters: {}, subjects: SUBJECTS }), "sample").items!;
    expect(items).toEqual(["Mathematics: 60% of the score, 4 topics, 12 questions each, and 2 extra going to the topics with the most questions in the bank.", "English: 40% of the score, 3 topics, 16 questions each, and 2 extra going to the topics with the most questions in the bank."]);
    expect(section(methodology({ parameters: {} }), "sample").paragraphs.join(" ")).toContain("No required subjects are set yet");
    expect(section(methodology({ parameters: {}, subjects: [{ title: "Art", weight: 100, topics: 1, quotaPerTopic: 1, remainder: 0 }] }), "sample").items).toEqual(["Art: 100% of the score, 1 topic, 1 question each."]);
  });

  it("names the policy version and its identifier, so a printed page can be matched to a stored result", () => {
    const m = methodology({ parameters: {}, version: { versionNo: 3, status: "APPROVED", effectiveFrom: "2026-09-01", contentHash: "abc123" } });
    expect(m.facts.slice(0, 3)).toEqual([{ label: "Policy version", value: "Version 3, approved" }, { label: "Applies from", value: "1 September 2026" }, { label: "Identifier (content hash)", value: "abc123" }]);
  });

  it("states how the indices relate, the growth refusals and the rule for corrections", () => {
    const t = text(methodology({ parameters: {} }));
    expect(t).toContain("never added together or blended into one number");
    expect(t).toContain("refused, not estimated");
    expect(t).toContain("never silently changes an earlier ranking");
    expect(t).toContain("a new revision with a reason");
    expect(t).toContain("Missing evidence is never treated as a zero");
  });

  it("lists the known limits, including the one about answers with no time", () => {
    const limits = section(methodology({ parameters: {} }), "limits").items!;
    expect(limits).toEqual(KNOWN_LIMITS); expect(limits.join(" ")).toMatch(/no stored time counts as zero seconds/); expect(limits.length).toBe(4);
  });

  it("is the same words for the same policy, and shows no database code", () => {
    const a = methodology({ parameters: { sample_cap: 8 }, subjects: SUBJECTS }), b = methodology({ parameters: { sample_cap: 8 }, subjects: SUBJECTS });
    expect(a).toEqual(b);
    expect(text(a)).not.toMatch(/\b[A-Z]{2,}_[A-Z_]{2,}\b/);
  });

  it("exposes the defaults of the database as one object", () => {
    expect(Object.keys(DEFAULT_PARAMETERS).sort()).toEqual(["accepted_enrolment_verification", "competition_evidence", "counted_evidence", "coverage_threshold_pct", "practice_evidence", "repeat_rule", "sample_cap", "schema_version", "score_decimals", "tiebreak_order", "time_cap_seconds", "time_floor_seconds", "unknown_independence_before"]);
  });

  it("reads the subjects of a policy check and ignores anything else", () => {
    expect(subjectsFromDryRun([{ title: "Maths", weight: 60, topics: 4, quota_per_topic: 12, remainder: 2 }, { weight: "x" }])).toEqual([{ title: "Maths", weight: 60, topics: 4, quotaPerTopic: 12, remainder: 2 }, { title: "Subject", weight: 0, topics: 0, quotaPerTopic: null, remainder: null }]);
    expect(subjectsFromDryRun(null)).toEqual([]); expect(subjectsFromDryRun({})).toEqual([]);
  });
});

describe("the calls the scoring review page makes", () => {
  it("asks the database for the policies, a version's check and the dry run, and sends an empty baseline or limit as nothing", async () => {
    await api.policyList("m"); await api.policyCheck("v"); await api.scoringDryRun("v", "p", "", 0); await api.scoringDryRun("v", "p", "b", 25.7);
    expect(calls.map((c) => c.fn)).toEqual(["league_policy_list", "league_policy_dry_run", "league_scoring_dry_run", "league_scoring_dry_run"]);
    expect(calls[0].args).toEqual({ p_market: "m" }); expect(calls[1].args).toEqual({ p_version: "v" });
    expect(calls[2].args).toEqual({ p_version: "v", p_period: "p", p_baseline_period: null, p_limit: null });
    expect(calls[3].args).toEqual({ p_version: "v", p_period: "p", p_baseline_period: "b", p_limit: 25 });
  });

  it("turns the refusals of the dry run into sentences", async () => {
    for (const code of ["QB_FEATURE_DISABLED", "LG_NOT_AUTHORISED", "LG_POLICY_VERSION_NOT_FOUND", "LG_PERIOD_NOT_FOUND", "LG_PERIOD_MARKET", "LG_ARGUMENT_INVALID"]) {
      reply = { data: null, error: { message: code } };
      await expect(api.scoringDryRun("v", "p"), code).rejects.toMatchObject({ code, message: LEAGUE_MESSAGES[code] });
    }
  });

  it("has a sentence for every error the dry run can raise at a person, its own and those of the scope check it shares with slice L", () => {
    const own = readFileSync("supabase/migrations/20261205050000_league_scoring_review.sql", "utf8"), results = readFileSync("supabase/migrations/20261205040000_league_scoring_results.sql", "utf8");
    const raised = [...new Set([...own.matchAll(/'(LG_[A-Z_]+)'/g)].map((m) => m[1]))].filter((c) => c !== "LG_SOURCE_SHAPE");
    expect(raised.sort()).toEqual(["LG_ARGUMENT_INVALID", "LG_NOT_AUTHORISED"]);
    const shared = ["LG_POLICY_VERSION_NOT_FOUND", "LG_PERIOD_NOT_FOUND", "LG_PERIOD_MARKET"];
    for (const code of shared) expect(results, code).toContain(`'${code}'`);
    for (const code of [...raised, ...shared]) expect(LEAGUE_MESSAGES[code], code).toBeTruthy();
  });
});
