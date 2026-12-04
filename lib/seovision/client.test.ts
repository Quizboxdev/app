import { afterEach, describe, expect, it, vi } from "vitest";
import { SeovisionBlogClient } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("SeovisionBlogClient", () => {
  it("calls the articles endpoint with the X-API-Key header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { articles: [], total: 0, page: 2, limit: 5 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new SeovisionBlogClient("svblog_test", "https://app.seovision.io/").getArticles(2, 5);
    expect(out.total).toBe(0);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://app.seovision.io/api/integrations/nextjs-blog/articles?page=2&limit=5");
    expect((init.headers as Record<string, string>)["X-API-Key"]).toBe("svblog_test");
  });

  it("returns null for an unknown article and throws without a key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
    expect(await new SeovisionBlogClient("k").getArticle("nope")).toBeNull();
    await expect(new SeovisionBlogClient("").getArticles()).rejects.toThrow(/SEOVISION_BLOG_API_KEY/);
  });
});
