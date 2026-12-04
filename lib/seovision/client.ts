/**
 * Seovision Blog API client — NO-NPM FALLBACK COPY.
 *
 * The starter imports from the `@seovision/nextjs-blog` npm package (same
 * code, same API). If you'd rather not add the dependency, copy THIS file
 * into your project instead and change the starter's imports from
 * "@seovision/nextjs-blog" to this file's path — nothing else differs.
 *
 * Server-side ONLY. The API key must come from the SEOVISION_BLOG_API_KEY env
 * var — never expose it with a NEXT_PUBLIC_ prefix, never call this from
 * client components. Zero dependencies (native fetch), and every request is
 * cached by Next.js with the "seovision-blog" tag, which the companion
 * /api/seovision/revalidate route clears when Seovision publishes — so new
 * articles appear immediately while normal traffic serves cached pages.
 */

const DEFAULT_BASE_URL = "https://app.seovision.io";
const ARTICLES_PATH = "/api/integrations/nextjs-blog/articles";
const CACHE_TAG = "seovision-blog";
/** Fallback ISR window (seconds) if a revalidate ping is ever missed. */
const CACHE_SECONDS = 86_400;

export type ArticleSummary = {
  id: string;
  title: string;
  slug: string;
  meta_description: string;
  image_url: string;
  tags: string[];
  published_at: string;
  created_at: string;
  updated_at: string;
  reading_time_minutes: number;
};

export type Article = ArticleSummary & {
  html: string;
  content_markdown: string;
  excerpt: string;
  seo_title: string;
  author: { name: string; title: string; avatar_url: string } | null;
  schema_json_ld: unknown;
};

export type ArticleList = {
  articles: ArticleSummary[];
  total: number;
  page: number;
  limit: number;
};

export class SeovisionBlogClient {
  private apiKey: string;
  private baseUrl: string;

  constructor(apiKey?: string, baseUrl?: string) {
    this.apiKey = apiKey ?? process.env.SEOVISION_BLOG_API_KEY ?? "";
    this.baseUrl = (baseUrl ?? process.env.SEOVISION_API_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  private async request<T>(path: string): Promise<{ status: number; data: T | null }> {
    if (!this.apiKey) {
      throw new Error("SEOVISION_BLOG_API_KEY is not set. Add it to .env.local (server-side only).");
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { "X-API-Key": this.apiKey },
      next: { revalidate: CACHE_SECONDS, tags: [CACHE_TAG] },
    });
    if (res.status === 404) return { status: 404, data: null };
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || `Seovision Blog API request failed with status ${res.status}.`);
    }
    const body = (await res.json()) as { data: T };
    return { status: res.status, data: body.data };
  }

  /** Paginated published-article summaries, newest first. Pages are 1-based. */
  async getArticles(page = 1, limit = 12): Promise<ArticleList> {
    const { data } = await this.request<ArticleList>(`${ARTICLES_PATH}?page=${page}&limit=${limit}`);
    return data ?? { articles: [], total: 0, page, limit };
  }

  /** Summaries filtered by tag. */
  async getTagArticles(tag: string, page = 1, limit = 12): Promise<ArticleList> {
    const { data } = await this.request<ArticleList>(
      `${ARTICLES_PATH}?page=${page}&limit=${limit}&tag=${encodeURIComponent(tag)}`,
    );
    return data ?? { articles: [], total: 0, page, limit };
  }

  /** One published article with its full body, or null when not found. */
  async getArticle(slug: string): Promise<Article | null> {
    const { data } = await this.request<{ article: Article }>(`${ARTICLES_PATH}/${encodeURIComponent(slug)}`);
    return data?.article ?? null;
  }

  /** Every published summary (pages through the API) — used by the sitemap. */
  async getAllArticles(limit = 50): Promise<ArticleSummary[]> {
    const all: ArticleSummary[] = [];
    let page = 1;
    for (;;) {
      const { articles, total } = await this.getArticles(page, limit);
      all.push(...articles);
      if (all.length >= total || articles.length === 0) return all;
      page += 1;
    }
  }
}

/** Shared instance — reads SEOVISION_BLOG_API_KEY lazily on first request. */
export const seovision = new SeovisionBlogClient();
