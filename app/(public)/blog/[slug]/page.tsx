/* eslint-disable @next/next/no-img-element -- covers are hosted by SeoVision; see ArticleCard */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PublicShell from "@/components/public/PublicShell";
import { seovision } from "@/lib/seovision/client";
import { formatDate } from "../_components/format";
import "../_components/blog.css";
import "../article-content.css";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const article = await seovision.getArticle(slug);
  if (!article) return { title: "Article not found | QuizBox" };
  const title = article.seo_title || article.title;
  return {
    title: `${title} | QuizBox`,
    description: article.meta_description,
    alternates: { canonical: `/blog/${encodeURIComponent(article.slug)}` },
    openGraph: { title, description: article.meta_description, type: "article", ...(article.image_url ? { images: [{ url: article.image_url }] } : {}) },
  };
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = await seovision.getArticle(slug);
  if (!article) notFound();
  return (
    <PublicShell>
      <div className="qbp-wrap" style={{ paddingTop: 32, paddingBottom: 64 }}>
        <div className="qbb-article">
          {article.schema_json_ld ? (
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(article.schema_json_ld).replace(/</g, "\\u003c") }} />
          ) : null}
          <p className="qbp-meta"><Link href="/blog">← Back to blog</Link></p>
          {article.tags.length > 0 && (
            <div className="qbb-tags" style={{ marginTop: 16 }}>
              {article.tags.map((t) => <Link key={t} className="qbb-tag" href={`/blog/tag/${encodeURIComponent(t)}`}>{t}</Link>)}
            </div>
          )}
          <h1>{article.title}</h1>
          <p className="qbp-meta qbb-byline">
            {article.author?.avatar_url ? <img src={article.author.avatar_url} alt="" className="qbb-avatar" /> : null}
            {article.author ? <strong>{article.author.name}</strong> : null}
            <time dateTime={article.published_at}>{formatDate(article.published_at)}</time>
            <span aria-hidden="true">·</span><span>{article.reading_time_minutes} min read</span>
          </p>
          {article.image_url ? <img src={article.image_url} alt={article.title} className="qbb-cover qbb-hero" /> : null}
          <article className="seovision-article" dangerouslySetInnerHTML={{ __html: article.html }} />
        </div>
      </div>
    </PublicShell>
  );
}
