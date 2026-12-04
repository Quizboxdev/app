import Link from "next/link";

/** Previous / Next links. `basePath` is /blog or /blog/tag/<slug>. */
export default function Pagination({ basePath, page, totalPages }: { basePath: string; page: number; totalPages: number }) {
  if (totalPages <= 1) return null;
  const hrefFor = (p: number) => (p <= 1 ? basePath : `${basePath}?page=${p}`);
  return (
    <nav className="qbb-pager" aria-label="Pagination">
      {page > 1 ? <Link className="qbp-btn2" href={hrefFor(page - 1)}>← Previous</Link> : <span />}
      <span className="qbp-meta">Page {page} of {totalPages}</span>
      {page < totalPages ? <Link className="qbp-btn2" href={hrefFor(page + 1)}>Next →</Link> : <span />}
    </nav>
  );
}
