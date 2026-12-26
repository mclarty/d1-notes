import { describe, expect, it } from "vitest";
import { attachmentMarkdown, isSafeEditorHref, parseAttachmentHref } from "../../src/shared/attachments";

describe("attachment markdown helpers", () => {
  it("parses private attachment links used by migrated notes", () => {
    expect(parseAttachmentHref("/api/attachments/abc123")).toEqual({ id: "abc123" });
    expect(parseAttachmentHref("https://notes.example.com/api/attachments/receipt-9")).toEqual({ id: "receipt-9" });
    expect(parseAttachmentHref("https://example.com/file.pdf")).toBeNull();
  });

  it("serializes image and file attachments as GFM", () => {
    expect(attachmentMarkdown("scan.png", "img1", "image/png")).toBe("![scan.png](/api/attachments/img1)");
    expect(attachmentMarkdown("receipt.pdf", "pdf1", "application/pdf")).toBe("[receipt.pdf](/api/attachments/pdf1)");
  });

  it("allows http(s), mail, and in-app attachment hrefs", () => {
    expect(isSafeEditorHref("/api/attachments/abc")).toBe(true);
    expect(isSafeEditorHref("https://example.com")).toBe(true);
    expect(isSafeEditorHref("mailto:notes@example.com")).toBe(true);
    expect(isSafeEditorHref("javascript:alert(1)")).toBe(false);
  });
});
