import type { PublicLeaderboard, PublicMarket, PublicMyRank } from "@/lib/api/league";

// What the public League page asks for and how it reads the answers. The database decides everything: whether the board is open,
// who is on it and under what name. Nothing here adds a field, and a closed board carries no data at all.

export const LEVELS = ["B7", "B8", "B9", "SHS1", "SHS2", "SHS3"] as const;
export const CATEGORIES = [
  { key: "MASTERY", label: "Mastery Champions", measure: "mastery" },
  { key: "PRACTICE", label: "Practice Champions", measure: "practice" },
  { key: "COMPETITION", label: "Competition Champions", measure: "competition results" },
  { key: "CURRICULUM", label: "Curriculum Champions", measure: "curriculum coverage" },
] as const;

export type Selection = { market: string; level: string; category: string };

const pick = (value: string | null, allowed: readonly string[], fallback: string) => (value && allowed.includes(value) ? value : fallback);

// The address bar is untrusted: anything not on the lists falls back to the first market, B7 and Mastery.
export function selectionFrom(search: string, markets: PublicMarket[]): Selection {
  const query = new URLSearchParams(search);
  return {
    market: pick(query.get("market"), markets.map((m) => m.id), markets[0]?.id ?? ""),
    level: pick(query.get("level"), LEVELS, "B7"),
    category: pick(query.get("category"), CATEGORIES.map((c) => c.key), "MASTERY"),
  };
}

export const selectionQuery = (s: Selection) => new URLSearchParams({ market: s.market, level: s.level, category: s.category }).toString();

export type BoardResult =
  | { state: "closed" }
  | { state: "error"; message: string }
  | { state: "ready"; board: PublicLeaderboard; myRank?: PublicMyRank };

export type BoardReaders = {
  publicLeaderboard: (market: string, level: string, category: string) => Promise<PublicLeaderboard>;
  publicMyRank: (market: string, level: string, category: string) => Promise<PublicMyRank>;
};

const isOff = (reason: unknown) => (reason as { code?: unknown } | null)?.code === "QB_FEATURE_DISABLED";

export async function loadBoard(readers: BoardReaders, s: Selection): Promise<BoardResult> {
  // The learner's own rank is a convenience: if only that call fails, the published board is still shown.
  const mine = readers.publicMyRank(s.market, s.level, s.category).catch(() => undefined);
  try {
    const board = await readers.publicLeaderboard(s.market, s.level, s.category);
    return { state: "ready", board, myRank: board.published ? await mine : undefined };
  } catch (reason) {
    return isOff(reason) ? { state: "closed" } : { state: "error", message: "The leaderboard could not be loaded. Please try again." };
  }
}

// Plan 14.3: say who was compared, and never claim the participants stand for a whole country.
export function marketClaim(marketName: string, level: string, category: string): string {
  const measure = CATEGORIES.find((c) => c.key === category)?.measure ?? "performance";
  return `Top-performing ${level} learners for ${measure} among eligible QuizBox participants in ${marketName}.`;
}

export const publishedOn = (iso: string | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;

export function movement(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value === 0) return "No change";
  return value > 0 ? `Up ${value}` : `Down ${Math.abs(value)}`;
}
