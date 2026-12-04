/* eslint-disable @next/next/no-img-element -- covers are hosted by SeoVision; see ArticleCard */
import Link from "next/link";
import type { ArticleSummary } from "@/lib/seovision/client";
import { formatDate } from "./format";

/** One article tile on the list and tag pages. */
export default function ArticleCard({ article }: { article: ArticleSummary }) {
  return (
    <Link href={`/blog/${encodeURIComponent(article.slug)}`} className="qbp-card qbb-card">
      {/* Plain <img>: article covers are hosted by SeoVision, so next/image would need a wide remote-host allowlist. */}
      {article.image_url ? <img src={article.image_url} alt="" loading="lazy" className="qbb-cover" /> : <div className="qbb-cover" aria-hidden="true" />}
      {article.tags.length > 0 && <p className="qbp-meta">{article.tags.join(" · ")}</p>}
      <h2 className="qbp-h3">{article.title}</h2>
      {article.meta_description && <p className="qbp-body">{article.meta_description}</p>}
      <p className="qbp-meta"><time dateTime={article.published_at}>{formatDate(article.published_at)}</time> · {article.reading_time_minutes} min read</p>
    </Link>
  );
}
