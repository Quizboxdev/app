import type { Metadata } from "next";
import PublicShell from "@/components/public/PublicShell";
import PageIntro from "@/components/public/PageIntro";
import { seovision } from "@/lib/seovision/client";
import ArticleCard from "./_components/ArticleCard";
import Pagination from "./_components/Pagination";
import "./_components/blog.css";

export const metadata: Metadata = {
  title: "Blog | QuizBox",
  description: "Articles and guides from the QuizBox team.",
  alternates: { canonical: "/blog" },
};

const PAGE_SIZE = 12;

// Server-rendered; the SeoVision client caches responses (tag "seovision-blog") and /api/seovision/revalidate clears them on publish.
export default async function BlogPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const { articles, total } = await seovision.getArticles(page, PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <PublicShell>
      <PageIntro crumb="Blog" title="Blog" lead="Articles and guides from the QuizBox team." />
      <section className="qbp-wrap" style={{ paddingBottom: 64 }} data-qb-section="blog">
        {articles.length === 0 ? (
          <p className="qbb-empty">No articles published yet. Check back soon.</p>
        ) : (
          <div className="qbb-grid">{articles.map((a) => <ArticleCard key={a.id} article={a} />)}</div>
        )}
        <Pagination basePath="/blog" page={page} totalPages={totalPages} />
      </section>
    </PublicShell>
  );
}
