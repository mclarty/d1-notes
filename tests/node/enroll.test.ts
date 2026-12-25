import { describe, expect, it } from "vitest";
import { aesGcmDecrypt, aesGcmEncrypt } from "../../src/shared/crypto";
import { buildEnrollUrl, enrollmentIsActive, parseEnrollLocation } from "../../src/shared/enroll";
import { randomBytes } from "../../src/shared/bytes";

describe("device enrollment links", () => {
  it("parses the invite token from the path and the wrap key from the fragment", () => {
    expect(parseEnrollLocation({ pathname: "/enroll", search: "?token=abc", hash: "#k=wrap-key" })).toEqual({
      token: "abc",
      wrapKey: "wrap-key",
    });
    expect(parseEnrollLocation({ pathname: "/", search: "?enroll=xyz", hash: "#k=zzz" })).toEqual({
      token: "xyz",
      wrapKey: "zzz",
    });
    expect(parseEnrollLocation({ pathname: "/", search: "", hash: "" })).toBeNull();
  });

  it("builds a link that keeps the wrap key in the fragment", () => {
    expect(buildEnrollUrl("https://notes.example.com", "tok", "secret")).toBe(
      "https://notes.example.com/enroll?token=tok#k=secret",
    );
  });

  it("treats used, revoked, or expired invites as inactive", () => {
    const now = 1_000;
    expect(enrollmentIsActive({ expires_at: 2_000, used_at: null, revoked_at: null }, now)).toBe(true);
    expect(enrollmentIsActive({ expires_at: 900, used_at: null, revoked_at: null }, now)).toBe(false);
    expect(enrollmentIsActive({ expires_at: 2_000, used_at: 1_100, revoked_at: null }, now)).toBe(false);
    expect(enrollmentIsActive({ expires_at: 2_000, used_at: null, revoked_at: 1_100 }, now)).toBe(false);
  });

  it("wraps the master secret so only the fragment key can unwrap it", async () => {
    const secret = randomBytes(32);
    const wrapKey = randomBytes(32);
    const blob = await aesGcmEncrypt(wrapKey, secret);
    expect(await aesGcmDecrypt(wrapKey, blob)).toEqual(secret);
    await expect(aesGcmDecrypt(randomBytes(32), blob)).rejects.toThrow();
  });
});
