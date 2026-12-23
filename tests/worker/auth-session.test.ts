import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/shared/bytes";

async function seedOwnerAndSession() {
  const token = "test-session-token";
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO owner (id, display_name, webauthn_user_id, master_public_key, recovery_wrapped_private_key, created_at)
     VALUES ('owner', 'Nick', 'dXNlcg', 'cHVibGlj', '{}', ?)`,
  )
    .bind(now)
    .run();
  await env.DB.prepare(
    `INSERT INTO sessions (id, token_hash, created_at, expires_at, last_seen_at) VALUES ('sess', ?, ?, ?, ?)`,
  )
    .bind(await sha256Hex(token), now, now + 60_000, now)
    .run();
  return token;
}

describe("passkey session handling", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("reports setup status on a fresh database", async () => {
    const response = await exports.default.fetch("https://notes.mclarty.me/api/setup/status");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ needsSetup: true, displayName: null, masterPublicKey: null });
  });

  it("issues registration options before setup", async () => {
    const response = await exports.default.fetch("https://notes.mclarty.me/api/setup/register/options", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://notes.mclarty.me" },
      body: JSON.stringify({ displayName: "Nick" }),
    });
    expect(response.status).toBe(200);
    const body = await response.json<{ challengeId: string; options: { challenge: string; rp: { id: string } } }>();
    expect(body.challengeId).toBeTruthy();
    expect(body.options.challenge).toBeTruthy();
    expect(body.options.rp.id).toBe("notes.mclarty.me");
  });

  it("rejects private API access without a session cookie", async () => {
    const response = await exports.default.fetch("https://notes.mclarty.me/api/notes");
    expect(response.status).toBe(401);
  });

  it("accepts a valid HttpOnly session cookie and logout clears it", async () => {
    const token = await seedOwnerAndSession();
    const authed = await exports.default.fetch("https://notes.mclarty.me/api/notes", {
      headers: { cookie: `d1notes_session=${token}` },
    });
    expect(authed.status).toBe(200);

    const logout = await exports.default.fetch("https://notes.mclarty.me/api/auth/logout", {
      method: "POST",
      headers: {
        cookie: `d1notes_session=${token}`,
        origin: "https://notes.mclarty.me",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie") || "").toContain("Max-Age=0");

    const after = await exports.default.fetch("https://notes.mclarty.me/api/notes", {
      headers: { cookie: `d1notes_session=${token}` },
    });
    expect(after.status).toBe(401);
  });
});
