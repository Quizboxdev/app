import { seovision } from "@/lib/seovision/client";

/**
 * Blog sitemap — submit /blog/sitemap.xml in Google Search Console (or merge
 * it into your site's main sitemap). URLs derive from the request origin, so
 * it works on every environment without configuration.
 */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const articles = await seovision.getAllArticles();

  const urls = [
    `  <url><loc>${origin}/blog</loc><changefreq>daily</changefreq></url>`,
    ...articles.map((article) => {
      const lastmod = article.updated_at || article.published_at;
      return `  <url><loc>${origin}/blog/${encodeURIComponent(article.slug)}</loc>${
        lastmod ? `<lastmod>${new Date(lastmod).toISOString()}</lastmod>` : ""
      }</url>`;
    }),
  ].join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
