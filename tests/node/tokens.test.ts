import { describe, expect, it } from "vitest";
import { hashApiToken, mintApiToken, parseScopes, tokenAllows, tokenAllowsCollection } from "../../src/shared/tokens";

describe("API token helpers", () => {
  it("mints unique tokens and hashes them stably", async () => {
    const a = mintApiToken();
    const b = mintApiToken();
    expect(a).not.toBe(b);
    expect(a.startsWith("d1n_")).toBe(true);
    expect(await hashApiToken(a)).toBe(await hashApiToken(a));
    expect(await hashApiToken(a)).not.toBe(await hashApiToken(b));
  });

  it("enforces scopes and collection restrictions", () => {
    expect(tokenAllows(["read"], "read")).toBe(true);
    expect(tokenAllows(["read"], "write")).toBe(false);
    expect(tokenAllows(["read", "write"], "write")).toBe(true);
    expect(tokenAllowsCollection(null, "abc")).toBe(true);
    expect(tokenAllowsCollection(["abc"], "abc")).toBe(true);
    expect(tokenAllowsCollection(["abc"], "zzz")).toBe(false);
    expect(parseScopes('["read","write","admin"]')).toEqual(["read", "write"]);
  });
});
