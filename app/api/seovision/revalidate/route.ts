import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";

/**
 * On-demand revalidation — Seovision calls this route right after publishing
 * or updating an article, so the change appears on your site immediately
 * instead of waiting out the daily cache window. Authenticated with the SAME
 * API key the blog reads with (Bearer), so there is exactly one secret to
 * manage. Safe to leave deployed: without the key the route does nothing.
 */
export async function POST(request: Request) {
  const key = process.env.SEOVISION_BLOG_API_KEY ?? "";
  const auth = request.headers.get("authorization") ?? "";
  if (!key || auth !== `Bearer ${key}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Clears every fetch cached with the "seovision-blog" tag (see lib/seovision).
  revalidateTag("seovision-blog");
  return NextResponse.json({ revalidated: true });
}
