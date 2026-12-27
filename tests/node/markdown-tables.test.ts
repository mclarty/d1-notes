import { marked } from "marked";
import { describe, expect, it } from "vitest";
import { wrapRenderedTables } from "../../public/src/markdown-tables";

marked.setOptions({ gfm: true, breaks: true });

function render(markdown: string): string {
  return wrapRenderedTables(marked.parse(markdown, { async: false }) as string);
}

describe("GFM Markdown table rendering", () => {
  it("renders a standard pipe table as HTML with alignment", () => {
    const html = render(`| Item | Qty | Price |
| :--- | :---: | ---: |
| Latte | 2 | $4.50 |
`);
    expect(html).toContain('<div class="table-scroll">');
    expect(html).toContain("<table>");
    expect(html).toContain("<th");
    expect(html).toContain("Item");
    expect(html).toContain("Latte");
    expect(html).toMatch(/align="left"|text-align:\s*left/);
    expect(html).toMatch(/align="center"|text-align:\s*center/);
    expect(html).toMatch(/align="right"|text-align:\s*right/);
  });

  it("renders tables without leading or trailing pipes", () => {
    const html = render(`Col A | Col B
--- | ---
one | two
`);
    expect(html).toContain("<table>");
    expect(html).toContain("Col A");
    expect(html).toContain("two");
  });

  it("keeps escaped pipes inside a cell", () => {
    const html = render(`| Expr | Meaning |
| --- | --- |
| a \\| b | or |
`);
    expect(html).toContain("a | b");
    expect(html).toContain("<table>");
  });

  it("does not treat pipe lines inside fenced code as tables", () => {
    const html = render("```\n| not | a table |\n| --- | --- |\n| x | y |\n```\n");
    expect(html).not.toContain("<table>");
    expect(html).toContain("| not | a table |");
  });

  it("renders inline Markdown inside cells", () => {
    const html = render(`| Style | Sample |
| --- | --- |
| bold | **Latte** |
| italic | *Cookie* |
| code | \`sku\` |
| strike | ~~old~~ |
| link | [D1](https://example.com) |
`);
    expect(html).toContain("<strong>Latte</strong>");
    expect(html).toContain("<em>Cookie</em>");
    expect(html).toContain("<code>sku</code>");
    expect(html).toContain("<del>old</del>");
    expect(html).toContain('href="https://example.com"');
  });

  it("wraps tables for horizontal scrolling without rewriting an existing wrapper", () => {
    const wrapped = wrapRenderedTables("<p>Hi</p><table><tr><td>A</td></tr></table>");
    expect(wrapped).toBe('<p>Hi</p><div class="table-scroll"><table><tr><td>A</td></tr></table></div>');
    expect(wrapRenderedTables(wrapped)).toBe(wrapped);
  });
});
