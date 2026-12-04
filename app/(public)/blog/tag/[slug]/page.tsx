import type { Metadata } from "next";
import Link from "next/link";
import PublicShell from "@/components/public/PublicShell";
import PageIntro from "@/components/public/PageIntro";
import { seovision } from "@/lib/seovision/client";
import ArticleCard from "../../_components/ArticleCard";
import Pagination from "../../_components/Pagination";
import "../../_components/blog.css";

const PAGE_SIZE = 12;
const tagOf = (slug: string) => { try { return decodeURIComponent(slug); } catch { return slug; } };

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const tag = tagOf((await params).slug);
  return { title: `${tag} | QuizBox Blog`, description: `Articles tagged “${tag}”.` };
}

export default async function TagPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ page?: string }> }) {
  const tag = tagOf((await params).slug);
  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const { articles, total } = await seovision.getTagArticles(tag, page, PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <PublicShell>
      <PageIntro crumb="Blog" title={tag} lead={`${total} article${total === 1 ? "" : "s"} tagged “${tag}”.`} />
      <section className="qbp-wrap" style={{ paddingBottom: 64 }} data-qb-section="blog-tag">
        <p className="qbp-meta" style={{ marginBottom: 16 }}><Link href="/blog">← All articles</Link></p>
        {articles.length === 0 ? (
          <p className="qbb-empty">No articles with this tag yet.</p>
        ) : (
          <div className="qbb-grid">{articles.map((a) => <ArticleCard key={a.id} article={a} />)}</div>
        )}
        <Pagination basePath={`/blog/tag/${encodeURIComponent(tag)}`} page={page} totalPages={totalPages} />
      </section>
    </PublicShell>
  );
}
