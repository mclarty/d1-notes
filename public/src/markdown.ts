import DOMPurify from "dompurify";
import hljs from "highlight.js";
import { marked } from "marked";
import { wrapRenderedTables } from "./markdown-tables";

marked.setOptions({ gfm: true, breaks: true });

export function renderMarkdown(markdown: string): string {
  const raw = marked.parse(markdown, { async: false }) as string;
  const clean = DOMPurify.sanitize(raw, { ADD_ATTR: ["target"] });
  const template = document.createElement("template");
  template.innerHTML = clean;
  template.content.querySelectorAll("pre code").forEach((block) => {
    hljs.highlightElement(block as HTMLElement);
  });
  template.content.querySelectorAll("a").forEach((anchor) => {
    anchor.setAttribute("rel", "noopener noreferrer");
  });
  return wrapRenderedTables(template.innerHTML);
}

export function excerptFromMarkdown(markdown: string): string {
  return markdown.replace(/[#*_`>\-\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}
