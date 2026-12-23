import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

async function seedPublicNote() {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO collections (id, name, slug, description, public_enabled, wrapped_dek, public_key, wrapped_private_key, created_at, updated_at)
     VALUES ('col-blog', 'Blog', 'blog', 'Public writing', 1, '{}', 'cGs', '{}', ?, ?)`,
  )
    .bind(now, now)
    .run();
  await env.DB.prepare(
    `INSERT INTO notes (id, collection_id, ciphertext, iv, envelope, short_slug, is_public, created_at, updated_at)
     VALUES ('note-1', 'col-blog', 'Y2lwaGVy', 'aXY', '{"kind":"dek","alg":"AES-256-GCM"}', 'hello-world', 1, ?, ?)`,
  )
    .bind(now, now)
    .run();
  await env.DB.prepare(
    `INSERT INTO public_notes (note_id, collection_id, short_slug, title, markdown, html, excerpt, published_at, updated_at)
     VALUES ('note-1', 'col-blog', 'hello-world', 'Hello World', 'Hello', '<p>Hello</p>', 'Hello', ?, ?)`,
  )
    .bind(now, now)
    .run();
}

describe("public SSR routing", () => {
  beforeEach(async () => {
    await reset();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    await seedPublicNote();
  });

  it("serves notes.mclarty.me/<shortURL> from the public snapshot", async () => {
    const response = await exports.default.fetch("https://notes.mclarty.me/hello-world");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("Hello World");
    expect(body).toContain("og:title");
  });

  it("serves collection subdomains and post URLs", async () => {
    const home = await exports.default.fetch("https://blog.mclarty.me/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("Hello World");

    const post = await exports.default.fetch("https://blog.mclarty.me/hello-world");
    expect(post.status).toBe(200);
    expect(await post.text()).toContain("<p>Hello</p>");
  });

  it("hides unpublished collection hosts", async () => {
    const response = await exports.default.fetch("https://personal.mclarty.me/");
    expect(response.status).toBe(404);
  });
});
