import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { encodePublicKey, generateHybridKeypair } from "../../src/shared/crypto";
import { hashApiToken } from "../../src/shared/tokens";

describe("bot write encrypts before D1 storage", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("stores ciphertext rather than the posted markdown", async () => {
    const keys = generateHybridKeypair();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO collections (id, name, slug, description, public_enabled, wrapped_dek, public_key, wrapped_private_key, created_at, updated_at)
       VALUES ('col-paper', 'Paper Trail', 'paper-trail', '', 0, '{}', ?, '{}', ?, ?)`,
    )
      .bind(encodePublicKey(keys.publicKey), now, now)
      .run();

    const token = "d1n_test_write_token_value_123456";
    await env.DB.prepare(
      `INSERT INTO api_tokens (id, name, token_hash, scopes, collection_ids, created_at) VALUES ('tok', 'writer', ?, '["write"]', NULL, ?)`,
    )
      .bind(await hashApiToken(token), now)
      .run();

    const response = await exports.default.fetch("https://notes.example.com/api/v1/notes", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        collection: "paper-trail",
        title: "Secret receipt",
        markdown: "PLAINTEXT_SHOULD_NOT_BE_STORED",
        tags: ["receipt"],
      }),
    });
    expect(response.status).toBe(201);
    const { id } = await response.json<{ id: string }>();
    const row = await env.DB.prepare("SELECT ciphertext, envelope FROM notes WHERE id = ?")
      .bind(id)
      .first<{ ciphertext: string; envelope: string }>();
    expect(row?.ciphertext).toBeTruthy();
    expect(row?.ciphertext.includes("PLAINTEXT_SHOULD_NOT_BE_STORED")).toBe(false);
    expect(row?.envelope).toContain("kem");

    const dump = await env.DB.prepare("SELECT ciphertext FROM notes").all<{ ciphertext: string }>();
    expect(JSON.stringify(dump.results)).not.toContain("PLAINTEXT_SHOULD_NOT_BE_STORED");
  });
});
