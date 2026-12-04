import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isNetworkFailure, NETWORK_ERROR_MESSAGE } from "@/lib/errors";
import { leagueMessage, type BackfillPreview } from "@/lib/league/text";

// Browser calls to the Academic League database functions (slices A and B of Phase 01). The database decides who may do what; this only asks and shows.
export class LeagueError extends Error { constructor(message: string, readonly code: string) { super(message); } }
const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
  if (error) {
    if (isNetworkFailure(error.message)) throw new LeagueError(NETWORK_ERROR_MESSAGE, "NETWORK");
    throw new LeagueError(leagueMessage(error.message), /\b(QB_FEATURE_DISABLED|LG_[A-Z_]+)\b/.exec(error.message)?.[1] ?? "");
  }
  return data as T;
};

export type District = { id: string; key: string; name: string };
export type Region = { id: string; key: string; name: string; districts: District[] };
export type Period = { id: string; academic_year: string; term: number; starts_on: string; ends_on: string };
export type GeoPreview = {
  schools_to_map: number; schools_without_region_text: number;
  regions: Array<{ key: string; name: string; schools: number; spellings: number; exists: boolean }>;
  districts: Array<{ region_key: string; key: string; name: string; schools: number; spellings: number }>;
};
export type GeoApplied = { regions_created: number; districts_created: number; schools_mapped: number };
export type Backfilled = { created: number; remaining: number };
export type Reconcile = { current_enrolments: number; counts: Record<string, number>; examples: Record<string, string[]> };

export const regions = (market: string) => rpc<Region[]>("league_regions", { p_market: market });
export const createRegion = (market: string, name: string) => rpc<Region>("league_region_create", { p_market: market, p_name: name });
export const createDistrict = (region: string, name: string) => rpc<District>("league_district_create", { p_region: region, p_name: name });
export const geoPreview = (market: string) => rpc<GeoPreview>("league_geo_preview", { p_market: market });
export const geoApply = (market: string) => rpc<GeoApplied>("league_geo_apply", { p_market: market, p_confirm: true });
export const periods = (market: string) => rpc<Period[]>("league_periods", { p_market: market });
export const createPeriod = (market: string, year: string, term: number, startsOn: string, endsOn: string) =>
  rpc<Period>("league_period_create", { p_market: market, p_academic_year: year, p_term: term, p_starts_on: startsOn, p_ends_on: endsOn });
export const backfillPreview = (market: string) => rpc<BackfillPreview>("league_backfill_preview", { p_market: market });
export const backfillApply = (market: string, limit = 500) => rpc<Backfilled>("league_backfill_apply", { p_market: market, p_confirm: true, p_limit: limit });
export const reconcileReport = (market: string) => rpc<Reconcile>("league_reconcile_report", { p_market: market });
