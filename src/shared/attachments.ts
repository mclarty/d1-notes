const ATTACHMENT_PATH = /^\/api\/attachments\/([^/]+)$/;

export interface AttachmentRef {
  id: string;
}

export function parseAttachmentHref(href: string, base = "https://notes.local"): AttachmentRef | null {
  try {
    const url = new URL(href, base);
    const match = url.pathname.match(ATTACHMENT_PATH);
    return match?.[1] ? { id: decodeURIComponent(match[1]) } : null;
  } catch {
    return null;
  }
}

export function attachmentMarkdown(filename: string, id: string, contentType: string): string {
  const safeName = filename.replace(/[[\]]/g, "");
  return contentType.startsWith("image/")
    ? `![${safeName}](/api/attachments/${id})`
    : `[${safeName}](/api/attachments/${id})`;
}

export function isSafeEditorHref(href: string): boolean {
  if (!href) return false;
  if (href.startsWith("/") || href.startsWith("#") || href.startsWith("./") || href.startsWith("../")) return true;
  try {
    const url = new URL(href, "https://notes.local");
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
}
