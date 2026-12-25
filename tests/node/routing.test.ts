import { describe, expect, it } from "vitest";
import {
  isPublicShortSlug,
  isValidCollectionSlug,
  parseHost,
} from "../../src/shared/routing";

describe("public hostname and subdomain routing", () => {
  it("routes the app hostname to the private app", () => {
    expect(parseHost("notes.example.com", "notes.example.com", "example.com")).toEqual({ kind: "app" });
  });

  it("routes collection subdomains", () => {
    expect(parseHost("blog.example.com", "notes.example.com", "example.com")).toEqual({
      kind: "collection",
      slug: "blog",
    });
    expect(parseHost("paper-trail.example.com", "notes.example.com", "example.com")).toEqual({
      kind: "collection",
      slug: "paper-trail",
    });
  });

  it("does not treat reserved subdomains as collections", () => {
    expect(parseHost("www.example.com", "notes.example.com", "example.com")).toEqual({ kind: "unknown" });
    expect(parseHost("notes.example.com", "notes.example.com", "example.com").kind).toBe("app");
  });

  it("supports local collection hosts", () => {
    expect(parseHost("blog.localhost", "notes.example.com", "example.com")).toEqual({
      kind: "collection",
      slug: "blog",
    });
    expect(parseHost("localhost", "notes.example.com", "example.com")).toEqual({ kind: "app" });
  });

  it("accepts public short URLs and rejects reserved app paths", () => {
    expect(isPublicShortSlug("/receipt-2026")).toBe(true);
    expect(isPublicShortSlug("/api")).toBe(false);
    expect(isPublicShortSlug("/settings")).toBe(false);
    expect(isPublicShortSlug("/enroll")).toBe(false);
    expect(isValidCollectionSlug("blog")).toBe(true);
    expect(isValidCollectionSlug("notes")).toBe(false);
  });
});
