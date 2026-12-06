import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanDate, cleanId, cleanNodeType, curriculumConsoleClient } from "./data";

const fixture = vi.hoisted(() => {
  const state = { cookie: true, user: true, roles: ["platform_admin"], setting: true as unknown, roleError: false };
  const getUser = vi.fn(async () => ({ data: { user: state.user ? { id: "admin" } : null }, error: null }));
  const rpc = vi.fn(async () => ({ data: { roles: state.roles }, error: state.roleError ? { message: "Error" } : null }));
  const maybeSingle = vi.fn(async () => ({ data: { value: state.setting }, error: null }));
  const lookup = { eq: () => lookup, maybeSingle };
  const client = { auth: { getUser }, rpc, from: vi.fn(() => ({ select: () => lookup })) };
  return { state, client };
});

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => fixture.state.cookie ? [{ name: "sb-quizbox-auth-token", value: "fixture" }] : [] }),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => fixture.client }));

describe("curriculum console request validation", () => {
  it("accepts valid types and dates, with no parsing of arbitrary nested parameters", () => {
    expect(cleanId("00000000-0000-4000-8000-000000000005")).toBe("00000000-0000-4000-8000-000000000005");
    expect(cleanId(["00000000-0000-4000-8000-000000000005"])).toBeNull();
    expect(cleanDate("2026-02-29")).toBeNull();
    expect(cleanDate("2028-02-29")).toBe("2028-02-29");
    expect(cleanNodeType("learning_indicator")).toBe("learning_indicator");
    expect(cleanNodeType("unexpected")).toBe("topic");
  });
});

describe("curriculum console authentication and default-off behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example-ci.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_ci_dummy");
    Object.assign(fixture.state, { cookie: true, user: true, roles: ["platform_admin"], setting: true, roleError: false });
  });

  it("does not load RPC data from an unauthenticated request", async () => {
    fixture.state.cookie = false;
    expect(await curriculumConsoleClient()).toBeNull();
    expect(fixture.client.auth.getUser).not.toHaveBeenCalled();
    fixture.state.cookie = true;
    fixture.state.user = false;
    expect(await curriculumConsoleClient()).toBeNull();
    expect(fixture.client.rpc).not.toHaveBeenCalled();
  });

  it("requires the authoritative role and an explicitly true flag", async () => {
    for (const value of [undefined, null, false, "true"]) {
      fixture.state.setting = value;
      expect(await curriculumConsoleClient()).toBeNull();
    }
    fixture.state.setting = true;
    fixture.state.roles = ["school_admin"];
    expect(await curriculumConsoleClient()).toBeNull();
    fixture.state.roles = ["platform_admin"];
    fixture.state.roleError = true;
    expect(await curriculumConsoleClient()).toBeNull();
    fixture.state.roleError = false;
    expect(await curriculumConsoleClient()).toBe(fixture.client);
  });
});
