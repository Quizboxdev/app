import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The middleware end to end with a stand-in for the sign-in service: off by default, turns signed-out visitors away when on, and never locks people out during an outage.
const getUser = vi.fn(); const created = vi.fn();
vi.mock("@supabase/ssr", () => ({ createServerClient: (...a: unknown[]) => { created(...a); return { auth: { getUser } }; } }));
import { middleware } from "./middleware";

const COOKIE = "sb-projref-auth-token=base64-abc";
const req = (path: string, opts: { cookie?: boolean; host?: string; prefetch?: boolean } = {}) => new NextRequest(`https://www.quizbox.io${path}`, { headers: { host: opts.host ?? "www.quizbox.io", ...(opts.cookie ? { cookie: COOKIE } : {}), ...(opts.prefetch ? { "next-router-prefetch": "1" } : {}) } });
beforeEach(() => { vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon"); getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null }); });
afterEach(() => { vi.unstubAllEnvs(); getUser.mockReset(); created.mockReset(); });
const location = (r: Response) => r.headers.get("location");

describe("middleware", () => {
  it("does nothing to protected pages while the guard is off", async () => {
    const res = await middleware(req("/admin"));
    expect(res.status).toBe(200); expect(location(res)).toBeNull(); expect(getUser).not.toHaveBeenCalled();
  });
  it("still sends the challenge host to the main site, guard or no guard", async () => {
    const res = await middleware(req("/some-quiz", { host: "challenge.quizbox.io" }));
    expect(res.status).toBe(307); expect(location(res)).toBe("https://www.quizbox.io/challenges/some-quiz");
  });
  describe("the static home page (audit UX-030): what used to be decided inside it is decided here", () => {
    it("forwards an email-link result on / to the auth callback, keeping every parameter", async () => {
      const res = await middleware(req("/?code=abc&type=recovery"));
      expect(res.status).toBe(307); expect(location(res)).toBe("https://www.quizbox.io/auth/callback?code=abc&type=recovery");
    });
    it("serves /opening to a visitor with a session cookie, without changing the address", async () => {
      const res = await middleware(req("/", { cookie: true }));
      expect(res.headers.get("x-middleware-rewrite")).toBe("https://www.quizbox.io/opening"); expect(location(res)).toBeNull();
    });
    it("leaves a signed-out visitor on the cached home page", async () => {
      const res = await middleware(req("/"));
      expect(res.status).toBe(200); expect(res.headers.get("x-middleware-rewrite")).toBeNull(); expect(getUser).not.toHaveBeenCalled();
    });
    it("serves an earlier policy version (?v=2) through the dynamic version page, and the plain policy page untouched", async () => {
      expect((await middleware(req("/terms?v=2"))).headers.get("x-middleware-rewrite")).toBe("https://www.quizbox.io/policy-version/terms?v=2");
      expect((await middleware(req("/refunds?v=1"))).headers.get("x-middleware-rewrite")).toBe("https://www.quizbox.io/policy-version/refunds?v=1");
      expect((await middleware(req("/terms"))).headers.get("x-middleware-rewrite")).toBeNull();
      expect((await middleware(req("/pricing?v=2"))).headers.get("x-middleware-rewrite")).toBeNull();
    });
    it("does not rewrite other pages for cookie holders", async () => {
      expect((await middleware(req("/pricing", { cookie: true }))).headers.get("x-middleware-rewrite")).toBeNull();
    });
  });
  describe("with the guard on", () => {
    beforeEach(() => vi.stubEnv("QB_SERVER_GUARD", "on"));
    it("lets public pages and API routes through untouched, without asking the sign-in service", async () => {
      for (const p of ["/", "/login", "/pricing", "/help", "/challenges/x", "/api/payments/webhook/paystack", "/terms"]) { const res = await middleware(req(p)); expect(res.status, p).toBe(200); expect(location(res), p).toBeNull(); }
      expect(getUser).not.toHaveBeenCalled();
    });
    it("sends a signed-out request for a protected page to login, without calling the service, and remembers a quiz link", async () => {
      let res = await middleware(req("/admin")); expect(res.status).toBe(307); expect(location(res)).toBe("https://www.quizbox.io/login");
      res = await middleware(req("/play/some-quiz")); expect(location(res)).toBe("https://www.quizbox.io/login?next=%2Fplay%2Fsome-quiz");
      expect(getUser).not.toHaveBeenCalled();
    });
    it("remembers a competition registration link and its source through the sign-in redirect", async () => {
      const res = await middleware(req("/interschool/join/spelling-cup?src=whatsapp"));
      expect(location(res)).toBe("https://www.quizbox.io/login?next=%2Finterschool%2Fjoin%2Fspelling-cup%3Fsrc%3Dwhatsapp");
    });
    it("lets a verified session through, and sends an expired or forged one to login", async () => {
      expect((await middleware(req("/teacher/classes", { cookie: true }))).status).toBe(200);
      getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthApiError", message: "invalid JWT" } });
      const res = await middleware(req("/teacher/classes", { cookie: true })); expect(res.status).toBe(307); expect(location(res)).toBe("https://www.quizbox.io/login");
    });
    it("fails open when the sign-in service cannot be reached or throws", async () => {
      getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthRetryableFetchError", message: "fetch failed" } });
      expect((await middleware(req("/student", { cookie: true }))).status).toBe(200);
      getUser.mockRejectedValue(new Error("network down"));
      expect((await middleware(req("/student", { cookie: true }))).status).toBe(200);
    });
    it("does not verify background prefetches, but still turns away a prefetch with no session", async () => {
      expect((await middleware(req("/student", { cookie: true, prefetch: true }))).status).toBe(200); expect(getUser).not.toHaveBeenCalled();
      expect((await middleware(req("/student", { prefetch: true }))).status).toBe(307);
    });
  });
});
