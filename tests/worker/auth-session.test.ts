import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/shared/bytes";

async function seedOwnerAndSession() {
  const token = "test-session-token";
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO owner (id, display_name, webauthn_user_id, master_public_key, recovery_wrapped_private_key, created_at)
     VALUES ('owner', 'Ada', 'dXNlcg', 'cHVibGlj', '{}', ?)`,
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
    const response = await exports.default.fetch("https://notes.example.com/api/setup/status");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ needsSetup: true, displayName: null, masterPublicKey: null, appName: "D1 Notes" });
  });

  it("issues registration options before setup", async () => {
    const response = await exports.default.fetch("https://notes.example.com/api/setup/register/options", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://notes.example.com" },
      body: JSON.stringify({ displayName: "Ada" }),
    });
    expect(response.status).toBe(200);
    const body = await response.json<{ challengeId: string; options: { challenge: string; rp: { id: string } } }>();
    expect(body.challengeId).toBeTruthy();
    expect(body.options.challenge).toBeTruthy();
    expect(body.options.rp.id).toBe("notes.example.com");
  });

  it("rejects private API access without a session cookie", async () => {
    const response = await exports.default.fetch("https://notes.example.com/api/notes");
    expect(response.status).toBe(401);
  });

  it("accepts a valid HttpOnly session cookie and logout clears it", async () => {
    const token = await seedOwnerAndSession();
    const authed = await exports.default.fetch("https://notes.example.com/api/notes", {
      headers: { cookie: `d1notes_session=${token}` },
    });
    expect(authed.status).toBe(200);

    const logout = await exports.default.fetch("https://notes.example.com/api/auth/logout", {
      method: "POST",
      headers: {
        cookie: `d1notes_session=${token}`,
        origin: "https://notes.example.com",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie") || "").toContain("Max-Age=0");

    const after = await exports.default.fetch("https://notes.example.com/api/notes", {
      headers: { cookie: `d1notes_session=${token}` },
    });
    expect(after.status).toBe(401);
  });
});
