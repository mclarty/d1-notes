export const EXPORT_COPIED_LABEL = "Copied Markdown";
export const EXPORT_COPY_FAILED_LABEL = "Could not copy Markdown.";

export interface ExportMenuState {
  open: boolean;
}

export type ExportMenuEvent =
  | { type: "toggle" }
  | { type: "close" }
  | { type: "select" }
  | { type: "escape" }
  | { type: "outside" };

export function createExportMenuState(): ExportMenuState {
  return { open: false };
}

export function reduceExportMenu(state: ExportMenuState, event: ExportMenuEvent): ExportMenuState {
  if (event.type === "toggle") return { open: !state.open };
  if (event.type === "close" || event.type === "select" || event.type === "escape" || event.type === "outside") {
    return { open: false };
  }
  return state;
}

export function leadingMarkdownH1(markdown: string): string | null {
  const match = markdown.replace(/^\uFEFF/, "").match(/^\s*#\s+(.+?)\s*(?:\r?\n|$)/);
  return match?.[1]?.trim() || null;
}

export function stripMatchingLeadingH1(markdown: string, title: string): string {
  const heading = leadingMarkdownH1(markdown);
  if (!heading || heading !== title.trim()) return markdown;
  return markdown.replace(/^\uFEFF/, "").replace(/^\s*#\s+.+?\s*(?:\r?\n+|$)/, "");
}

/**
 * Builds clipboard Markdown from the note title and body.
 * Title is stored separately from the GFM body, so export prepends `# <Title>`
 * unless the body already starts with a matching H1.
 */
export function noteMarkdownForExport(title: string, markdown: string): string {
  const trimmedTitle = title.trim() || "Untitled";
  const body = markdown.replace(/^\uFEFF/, "");
  const heading = leadingMarkdownH1(body);
  if (heading === trimmedTitle) {
    return body.replace(/\s+$/, "") + "\n";
  }
  const cleaned = body.replace(/^\s+/, "").replace(/\s+$/, "");
  return cleaned ? `# ${trimmedTitle}\n\n${cleaned}\n` : `# ${trimmedTitle}\n`;
}

export function notePreviewContent(title: string, markdown: string): { title: string; body: string } {
  const trimmedTitle = title.trim() || "Untitled";
  return {
    title: trimmedTitle,
    body: stripMatchingLeadingH1(markdown, trimmedTitle),
  };
}

export interface ClipboardWriter {
  writeText(value: string): Promise<void>;
}

export async function copyTextToClipboard(
  text: string,
  clipboard?: ClipboardWriter | null,
  fallbackCopy?: (value: string) => boolean,
): Promise<boolean> {
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy copy path.
    }
  }
  return fallbackCopy ? fallbackCopy(text) : false;
}
