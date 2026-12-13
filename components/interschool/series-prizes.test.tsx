import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// First paint of the series and prize screens. The database repeats every permission; these check what is shown to whom, and that nothing new appears while a switch is off.
const state = vi.hoisted(() => ({ flags: {} as Record<string, boolean | null>, loaded: [] as unknown[], call: 0 }));
vi.mock("next/link", () => ({ default: ({ children, href, className }: any) => <a href={href} className={className}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/components/interschool/useFlagState", () => ({ useFlagState: (name: string) => (name in state.flags ? state.flags[name] : false) }));
vi.mock("@/components/interschool/ui", async (original) => {
  const real = await original<typeof import("./ui")>();
  // answers each useLoad on a page in the order the page calls them
  return { ...real, useLoad: () => ({ data: state.loaded[state.call++], error: "", reload: async () => undefined }) };
});

import { MyPrizeCard, PrizeRulesForm, WinnersTable, rulesComplete, toRules } from "./PrizeViews";
import SeriesCard from "./SeriesCard";
import SeriesPage from "@/app/(app)/interschool/series/page";
import PrizesPage from "@/app/(app)/interschool/prizes/page";
import HubPage from "@/app/(app)/interschool/page";
import ManagePage from "@/app/(app)/interschool/manage/page";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { phoneLooksRight, placeName, prizeText } from "@/lib/interschool/text";
import type { MyPrize, Prize, Series } from "@/lib/interschool/types";

const noop = () => undefined;
const actions = { verify: noop, approve: noop, paid: noop, hold: noop, cancel: noop };
const prize = (over: Partial<Prize> = {}): Prize => ({ id: "p1", division: "Basic 7", rank: 1, kind: "CASH", amount_minor: 20000, description: "", status: "CLAIMED", hold_reason: null, winner: "Ama Owusu", payee_name: "Ama Owusu", payee_phone: "0244123456", name_match: true, ...over });
const mine = (over: Partial<MyPrize> = {}): MyPrize => ({ id: "p1", competition_id: "c1", competition: "Weekly Cup", division: "Basic 7", rank: 2, kind: "AIRTIME", amount_minor: 5000, description: "", status: "AWAITING_CLAIM", hold_reason: null, payee_name: null, payee_phone: null, payment_reference: null, paid_at: null, ...over });
const series: Series = { id: "s1", title: "Friday Maths Cup", status: "ACTIVE", cadence_days: 7, template_competition_id: "c1", next_starts_at: "2026-12-19T08:00:00Z",
  weeks: [{ competition_id: "c1", slug: "a", title: "Week one", status: "PUBLISHED", starts_at: "2026-12-05T08:00:00Z" }, { competition_id: "c2", slug: "b", title: "Week two", status: "DRAFT", starts_at: "2026-12-12T08:00:00Z" }] };
const card = (over: Partial<Parameters<typeof SeriesCard>[0]> = {}) => renderToStaticMarkup(<SeriesCard series={series} busy={false} prizesOn={false} onCreateWeek={noop} onStatus={noop} onShowUsage={noop} onCopyPrizes={noop} {...over} />);

beforeEach(() => { state.flags = {}; state.loaded = []; state.call = 0; });

describe("switched off", () => {
  it("ships both switches off", () => {
    expect(DEFAULT_FLAGS.interschool_series).toBe(false);
    expect(DEFAULT_FLAGS.interschool_prizes).toBe(false);
  });
  it("shows a plain message on the new pages and waits while the switches load", () => {
    expect(renderToStaticMarkup(<SeriesPage />)).toContain("Weekly series are not switched on.");
    expect(renderToStaticMarkup(<PrizesPage />)).toContain("Prizes are not switched on.");
    state.flags = { interschool_series: null, interschool_prizes: null };
    expect(renderToStaticMarkup(<SeriesPage />)).not.toContain("not switched on");
    expect(renderToStaticMarkup(<PrizesPage />)).toContain("Loading");
  });
  it("adds no link to the existing screens until the switch is on", () => {
    const hub = () => { state.call = 0; state.loaded = [[], [], { can_create: { admin: false, sponsor: false, schools: [] }, competitions: [] }, []]; return renderToStaticMarkup(<HubPage />); };
    const manage = () => { state.call = 0; state.loaded = [{ can_create: { admin: true, sponsor: false, schools: [] }, competitions: [] }]; return renderToStaticMarkup(<ManagePage />); };
    expect(hub()).not.toContain("/interschool/prizes");
    expect(manage()).not.toContain("/interschool/series");
    state.flags = { interschool_prizes: true, interschool_series: true };
    expect(hub()).toContain('href="/interschool/prizes"');
    expect(manage()).toContain('href="/interschool/series"');
  });
});

describe("weekly series", () => {
  it("lists the weeks with a link to each and offers the next one", () => {
    const html = card();
    for (const text of ["Friday Maths Cup", "Week one", "Week two", "Create next week", "repeats every 7 days"]) expect(html).toContain(text);
    expect(html).toContain('href="/interschool/manage/c2"');
    expect(html).toContain('value="2026-12-19T08:00"');          // Ghana time is GMT
    expect(html).not.toContain("Copy prizes");
  });
  it("offers to copy prizes to a later draft week only when prizes are on, and no new week once paused", () => {
    expect([...card({ prizesOn: true }).matchAll(/Copy prizes from/g)]).toHaveLength(1);
    const paused = card({ series: { ...series, status: "PAUSED" } });
    expect(paused).not.toContain("Create next week");
    expect(paused).toContain("Resume");
  });
  it("shows how many questions each week used and repeated", () => {
    const html = card({ usage: { series: "s1", fresh_rule_on: true, weeks: [{ competition_id: "c2", title: "Week two", starts_at: series.weeks[1].starts_at, status: "DRAFT", questions: 100, repeated: 20 }] } });
    expect(html).toContain("Used before");
    expect(html).toContain("<td>100</td><td>20</td>");
  });
});

describe("prize rules", () => {
  it("turns cedis into pesewas, ranks by order and needs an amount or a name", () => {
    expect(toRules([{ kind: "CASH", amount: "200", description: " First " }, { kind: "GOODS", amount: "", description: "School bag" }])).toEqual([
      { rank: 1, kind: "CASH", amount_minor: 20000, description: "First" }, { rank: 2, kind: "GOODS", amount_minor: 0, description: "School bag" }]);
    expect(toRules([{ kind: "AIRTIME", amount: "0.29", description: "" }])[0].amount_minor).toBe(29);
    expect(rulesComplete([{ kind: "AIRTIME", amount: "", description: "" }])).toBe(false);
    expect(rulesComplete([{ kind: "GOODS", amount: "", description: "" }])).toBe(false);
    expect(rulesComplete([])).toBe(true);
  });
  it("shows a list and why it cannot be changed once locked", () => {
    const html = renderToStaticMarkup(<PrizeRulesForm rules={[{ rank: 1, kind: "CASH", amount_minor: 20000, description: "" }]} locked="Winners have been created." busy={false} onSave={noop} />);
    expect(html).toContain("1st place: GHS 200.00 cash");
    expect(html).toContain("Winners have been created.");
    expect(html).not.toContain("<form");
  });
  it("names places and prizes plainly", () => {
    expect([1, 2, 3, 4, 10].map(placeName)).toEqual(["1st place", "2nd place", "3rd place", "4th place", "10th place"]);
    expect(prizeText({ kind: "GOODS", amount_minor: 0, description: "" })).toBe("A prize");
  });
});

describe("winners", () => {
  const table = (p: Prize, admin: boolean) => renderToStaticMarkup(<WinnersTable prizes={[p]} admin={admin} busy={false} actions={admin ? actions : undefined} />);
  it("shows an organiser the winner and status but no payee, phone or buttons", () => {
    const html = table(prize({ payee_name: undefined, payee_phone: undefined }), false);
    expect(html).toContain("Ama Owusu");
    expect(html).not.toContain("Payee");
    expect(html).not.toContain("<button");
  });
  it("offers an administrator only the next step for each status", () => {
    expect(table(prize(), true)).toContain("Verify");
    expect(table(prize(), true)).not.toContain(">Approve<");
    expect(table(prize({ status: "VERIFIED" }), true)).toContain(">Approve<");
    expect(table(prize({ status: "APPROVED" }), true)).toContain("Record payment");
    expect(table(prize({ status: "HELD", hold_reason: "GUARDIAN_REQUIRED" }), true)).toContain("Check with the guardian first");
    expect(table(prize({ status: "PAID", payment_reference: "MOMO-1" }), true)).not.toContain("<button");
    expect(table(prize({ status: "VOID" }), true)).not.toContain("<button");
    expect(table(prize({ name_match: false }), true)).toContain("Name differs from the profile");
  });
});

describe("a winner's own prize", () => {
  const view = (p: MyPrize) => renderToStaticMarkup(<MyPrizeCard prize={p} busy={false} onClaim={noop} />);
  it("asks for a name and a Ghana number while it can be claimed, and never for a PIN", () => {
    const html = view(mine());
    expect(html).toContain("GHS 50.00 airtime");
    expect(html).toContain("Claim my prize");
    expect(html).toContain('autoComplete="tel"');
    expect(html).toContain("We never ask for your mobile money PIN");
    expect(view(mine({ status: "CLAIMED", payee_name: "Ama Owusu", payee_phone: "0244123456" }))).toContain("Correct my details");
  });
  it("has no form once checked, and does not show a learner the administrator's note", () => {
    for (const status of ["VERIFIED", "APPROVED", "PAID", "VOID"] as const) expect(view(mine({ status }))).not.toContain("<form");
    const held = view(mine({ status: "HELD", hold_reason: "suspected duplicate account" }));
    expect(held).not.toContain("duplicate");
    expect(held).toContain("we are checking something");
  });
  it("accepts the same Ghana numbers as the database", () => {
    for (const good of ["0244123456", "024 412 3456", "024-412-3456", "+233244123456", "233 55 123 4567", "0201234567"]) expect(phoneLooksRight(good)).toBe(true);
    for (const bad of ["12345", "0144123456", "024412345", "02441234567", "+44244123456", ""]) expect(phoneLooksRight(bad)).toBe(false);
  });
});
