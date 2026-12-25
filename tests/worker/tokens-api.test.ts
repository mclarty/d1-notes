import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/shared/bytes";
import { hashApiToken } from "../../src/shared/tokens";

async function seedSession() {
  const token = `sess-${crypto.randomUUID()}`;
  const now = Date.now();
  const owner = await env.DB.prepare("SELECT id FROM owner LIMIT 1").first();
  if (!owner) {
    await env.DB.prepare(
      `INSERT INTO owner (id, display_name, webauthn_user_id, master_public_key, recovery_wrapped_private_key, created_at)
       VALUES ('owner', 'Ada', 'dXNlcg', 'cHVibGlj', '{}', ?)`,
    )
      .bind(now)
      .run();
  }
  await env.DB.prepare(
    `INSERT INTO sessions (id, token_hash, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), await sha256Hex(token), now, now + 60_000, now)
    .run();
  return token;
}

describe("API token scoping and revocation", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("creates, uses, scopes, and revokes bot tokens", async () => {
    const session = await seedSession();
    const created = await exports.default.fetch("https://notes.example.com/api/tokens", {
      method: "POST",
      headers: {
        cookie: `d1notes_session=${session}`,
        origin: "https://notes.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "reader", scopes: ["read"] }),
    });
    expect(created.status).toBe(201);
    const { id, token } = await created.json<{ id: string; token: string }>();
    expect(token.startsWith("d1n_")).toBe(true);

    const stored = await env.DB.prepare("SELECT token_hash FROM api_tokens WHERE id = ?").bind(id).first<{ token_hash: string }>();
    expect(stored?.token_hash).toBe(await hashApiToken(token));
    expect(stored?.token_hash).not.toBe(token);

    const read = await exports.default.fetch("https://notes.example.com/api/v1/notes", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(read.status).toBe(200);

    const write = await exports.default.fetch("https://notes.example.com/api/v1/notes", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ collection: "paper-trail", title: "Nope", markdown: "x" }),
    });
    expect(write.status).toBe(403);

    const revoke = await exports.default.fetch(`https://notes.example.com/api/tokens/${id}`, {
      method: "DELETE",
      headers: { cookie: `d1notes_session=${session}`, origin: "https://notes.example.com" },
    });
    expect(revoke.status).toBe(200);

    const after = await exports.default.fetch("https://notes.example.com/api/v1/collections", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(after.status).toBe(401);
  });
});
