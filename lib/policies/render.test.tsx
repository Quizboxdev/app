import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { headingsOf, parseBlocks, RenderText } from "./render";

const html = (s: string) => renderToStaticMarkup(<RenderText source={s} />);

describe("policy text", () => {
  it("turns simple formatting into headings, paragraphs, lists, bold and links", () => {
    const out = html("# Terms\n\nFirst line\nsecond line of the same paragraph.\n\n## Your rights\n\n- one\n- **two**\n\n1. step a\n2. step b\n\nSee [the refund policy](/refunds) or [Paystack](https://paystack.com).");
    expect(out).toContain("<h2 id=\"terms\">Terms</h2>");
    expect(out).toContain("<p>First line second line of the same paragraph.</p>");
    expect(out).toContain("<h3 id=\"your-rights\">Your rights</h3>");
    expect(out).toContain("<ul><li>one</li><li><strong>two</strong></li></ul>");
    expect(out).toContain("<ol><li>step a</li><li>step b</li></ol>");
    expect(out).toContain('<a class="qbp-link" href="/refunds">the refund policy</a>');
    expect(out).toContain('href="https://paystack.com" target="_blank" rel="noopener noreferrer"');
  });
  it("never lets typed text run as code: HTML is escaped and unsafe links are shown as plain words", () => {
    const out = html("<script>alert(1)</script> and [click](javascript:alert(1)) and [data](data:text/html,x) and [x](//evil.example) and <img src=x onerror=alert(1)>");
    expect(out).not.toContain("<script"); expect(out).not.toContain("<img"); expect(out).not.toMatch(/href="javascript/i); expect(out).not.toMatch(/href="data:/i); expect(out).not.toContain('href="//evil');
    expect(out).toContain("&lt;script&gt;"); expect(out).toContain("click");
  });
  it("lists the second-level headings for a table of contents", () => {
    expect(headingsOf("# T\n\n## First part\n\ntext\n\n## **Second** part\n\n### minor")).toEqual([{ text: "First part", id: "first-part" }, { text: "Second part", id: "second-part" }]);
  });
  it("copes with Windows line endings, empty input and stray spaces", () => {
    expect(parseBlocks("")).toEqual([]);
    expect(parseBlocks("  \r\n\r\n  hello  \r\n")).toEqual([{ kind: "p", text: "hello" }]);
  });
  it("points help:slug links at another guide, in the public or the in-app place, and refuses a bad one", () => {
    const text = "See [how to join](help:join-a-class) and [bad](help:../../x) and [worse](help:Join_A_Class).";
    expect(renderToStaticMarkup(<RenderText source={text} />)).toContain('href="/help/join-a-class"');
    const app = renderToStaticMarkup(<RenderText source={text} helpBase="/guides" linkClass="qb-link" />);
    expect(app).toContain('<a class="qb-link" href="/guides/join-a-class">how to join</a>');
    expect(app).not.toContain("..");
    expect(app).not.toMatch(/href="[^"]*Join_A_Class/);
  });
});

describe("normalizeHeadings (help guides, audit UX-007)", () => {
  const guide = "## Your first steps\n\ntext\n\n### A detail\n\n## The menu\n\ntext";
  it("makes the smallest heading an h2 so the page never jumps from h1 to h3", () => {
    const out = renderToStaticMarkup(<RenderText source={guide} normalizeHeadings />);
    expect(out).toContain('<h2 id="your-first-steps">Your first steps</h2>');
    expect(out).toContain('<h3 id="a-detail">A detail</h3>');
    expect(out).toContain('<h2 id="the-menu">The menu</h2>');
    expect(out).not.toContain("<h4");
  });
  it("is unchanged for guides already typed with # and for policies (no option)", () => {
    expect(renderToStaticMarkup(<RenderText source={"# One\n\n## Two"} normalizeHeadings />)).toContain('<h2 id="one">One</h2>');
    expect(renderToStaticMarkup(<RenderText source={guide} />)).toContain('<h3 id="your-first-steps">');
  });
  it("leaves text without headings alone", () => {
    expect(renderToStaticMarkup(<RenderText source="just a paragraph" normalizeHeadings />)).toBe("<p>just a paragraph</p>");
  });
});

describe("help pictures", () => {
  it("shows a picture from the site's own help folder, on its own line, with its description", () => {
    const out = html("1. Open the page.\n![The sign-in page](/help-images/sign-in.webp)\n\nThen continue.");
    expect(out).toContain('<ol><li>Open the page.</li></ol><img src="/help-images/sign-in.webp" alt="The sign-in page" loading="lazy" decoding="async"');
    expect(out).toContain("<p>Then continue.</p>");
  });
  it("shows no picture from anywhere else", () => {
    for (const src of ["https://example.com/x.png", "//example.com/help-images/x.png", "/help-images/../icon.png", "/other/x.png", "data:image/png;base64,AAAA", "/help-images/x.svg"]) {
      expect(html(`![x](${src})`), src).not.toContain("<img");
    }
  });
});
