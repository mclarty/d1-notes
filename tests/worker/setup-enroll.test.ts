import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/shared/bytes";

const APP = "https://notes.example.com";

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

describe("first-run setup state and instance settings", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("reports a fresh instance as needing setup and uses env branding", async () => {
    const status = await exports.default.fetch(`${APP}/api/setup/status`);
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({
      needsSetup: true,
      displayName: null,
      appName: "D1 Notes",
    });

    const instance = await exports.default.fetch(`${APP}/api/instance`);
    expect(await instance.json()).toMatchObject({
      needsSetup: true,
      appHostname: "notes.example.com",
      baseDomain: "example.com",
    });
  });

  it("skips first-run setup when an owner already exists", async () => {
    await seedOwnerAndSession();
    const status = await exports.default.fetch(`${APP}/api/setup/status`);
    expect(await status.json()).toMatchObject({ needsSetup: false, displayName: "Ada" });

    const blocked = await exports.default.fetch(`${APP}/api/setup/register/options`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP },
      body: JSON.stringify({ displayName: "Ada" }),
    });
    expect(blocked.status).toBe(409);
  });

  it("stores editable instance settings after initialization", async () => {
    const session = await seedOwnerAndSession();
    const saved = await exports.default.fetch(`${APP}/api/settings`, {
      method: "PATCH",
      headers: {
        cookie: `d1notes_session=${session}`,
        origin: APP,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        appName: "Field Notes",
        displayName: "Ada Lovelace",
        dateFormat: "locale",
        theme: "dark",
        publicNotesEnabled: false,
        defaultCollectionName: "Inbox",
      }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      settings: {
        appName: "Field Notes",
        displayName: "Ada Lovelace",
        dateFormat: "locale",
        theme: "dark",
        publicNotesEnabled: false,
        defaultCollectionName: "Inbox",
      },
    });
  });
});

describe("passkey enrollment invites", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("creates a hashed, short-lived invite and rejects reuse after expiry or revoke", async () => {
    const session = await seedOwnerAndSession();
    const created = await exports.default.fetch(`${APP}/api/auth/enrollments`, {
      method: "POST",
      headers: {
        cookie: `d1notes_session=${session}`,
        origin: APP,
        "content-type": "application/json",
      },
      body: JSON.stringify({ wrappedMasterKey: { iv: "aXY", ciphertext: "Y2lwaGVy" } }),
    });
    expect(created.status).toBe(200);
    const invite = await created.json<{ id: string; token: string; expiresAt: number }>();
    expect(invite.token).toBeTruthy();
    expect(invite.expiresAt).toBeGreaterThan(Date.now());

    const stored = await env.DB.prepare("SELECT token_hash, wrapped_master_key FROM device_enrollments WHERE id = ?")
      .bind(invite.id)
      .first<{ token_hash: string; wrapped_master_key: string }>();
    expect(stored?.token_hash).toBe(await sha256Hex(invite.token));
    expect(stored?.token_hash).not.toBe(invite.token);
    expect(stored?.wrapped_master_key).toContain("ciphertext");

    const status = await exports.default.fetch(`${APP}/api/enroll/${invite.token}`);
    expect(status.status).toBe(200);

    await env.DB.prepare("UPDATE device_enrollments SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, invite.id).run();
    const expired = await exports.default.fetch(`${APP}/api/enroll/${invite.token}`);
    expect(expired.status).toBe(404);

    await env.DB.prepare("UPDATE device_enrollments SET expires_at = ?, revoked_at = NULL WHERE id = ?")
      .bind(Date.now() + 60_000, invite.id)
      .run();
    const revoke = await exports.default.fetch(`${APP}/api/auth/enrollments/${invite.id}`, {
      method: "DELETE",
      headers: { cookie: `d1notes_session=${session}`, origin: APP },
    });
    expect(revoke.status).toBe(200);
    const revoked = await exports.default.fetch(`${APP}/api/enroll/${invite.token}`);
    expect(revoked.status).toBe(404);
  });

  it("consumes an invite only once", async () => {
    const session = await seedOwnerAndSession();
    const created = await exports.default.fetch(`${APP}/api/auth/enrollments`, {
      method: "POST",
      headers: {
        cookie: `d1notes_session=${session}`,
        origin: APP,
        "content-type": "application/json",
      },
      body: JSON.stringify({ wrappedMasterKey: { iv: "aXY", ciphertext: "Y2lwaGVy" } }),
    });
    const invite = await created.json<{ id: string; token: string }>();
    await env.DB.prepare("UPDATE device_enrollments SET used_at = ? WHERE id = ?").bind(Date.now(), invite.id).run();

    const reused = await exports.default.fetch(`${APP}/api/enroll/register/options`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP },
      body: JSON.stringify({ token: invite.token }),
    });
    expect(reused.status).toBe(404);
  });

  it("refuses to delete the last remaining passkey", async () => {
    const session = await seedOwnerAndSession();
    await env.DB.prepare(
      `INSERT INTO passkeys (id, public_key, counter, device_type, backed_up, transports, name, created_at)
       VALUES ('pk1', 'cGs', 0, 'singleDevice', 0, '[]', 'Laptop', ?)`,
    )
      .bind(Date.now())
      .run();
    const denied = await exports.default.fetch(`${APP}/api/auth/passkeys/pk1`, {
      method: "DELETE",
      headers: { cookie: `d1notes_session=${session}`, origin: APP },
    });
    expect(denied.status).toBe(400);
  });
});
