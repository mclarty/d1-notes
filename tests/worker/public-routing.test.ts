import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/shared/bytes";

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

  it("serves notes.example.com/<shortURL> from the public snapshot", async () => {
    const response = await exports.default.fetch("https://notes.example.com/hello-world");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("Hello World");
    expect(body).toContain("og:title");
    expect(body).toMatch(/<time datetime="[^"]+" title="[^"]+">\d{4}-\d{2}-\d{2}<\/time>/);
  });

  it("serves collection subdomains and post URLs", async () => {
    const home = await exports.default.fetch("https://blog.example.com/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("Hello World");

    const post = await exports.default.fetch("https://blog.example.com/hello-world");
    expect(post.status).toBe(200);
    expect(await post.text()).toContain("<p>Hello</p>");
  });

  it("styles published GFM tables and keeps a horizontal scroll wrapper", async () => {
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO notes (id, collection_id, ciphertext, iv, envelope, short_slug, is_public, created_at, updated_at)
       VALUES ('note-table', 'col-blog', 'Y2lwaGVy', 'aXY', '{"kind":"dek","alg":"AES-256-GCM"}', 'inventory', 1, ?, ?)`,
    )
      .bind(now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO public_notes (note_id, collection_id, short_slug, title, markdown, html, excerpt, published_at, updated_at)
       VALUES ('note-table', 'col-blog', 'inventory', 'Inventory', '| Item | Qty |', '<div class="table-scroll"><table><thead><tr><th>Item</th><th>Qty</th></tr></thead><tbody><tr><td>Latte</td><td>2</td></tr></tbody></table></div>', 'Latte', ?, ?)`,
    )
      .bind(now, now)
      .run();
    const response = await exports.default.fetch("https://notes.example.com/inventory");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('class="table-scroll"');
    expect(body).toContain("<table>");
    expect(body).toContain("Latte");
    expect(body).toContain("overflow-x:auto");
    expect(body).toContain("article table");
  });

  it("hides unpublished collection hosts", async () => {
    const response = await exports.default.fetch("https://personal.example.com/");
    expect(response.status).toBe(404);
  });

  it("updates the public collection header after a published note moves collections", async () => {
    const now = Date.now();
    const session = "public-collection-session";
    await env.DB.prepare(
      `INSERT INTO collections (id, name, slug, description, public_enabled, wrapped_dek, public_key, wrapped_private_key, created_at, updated_at)
       VALUES ('col-personal', 'Personal', 'personal', 'Private notes', 0, '{}', 'cGs', '{}', ?, ?)`,
    )
      .bind(now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO owner (id, display_name, webauthn_user_id, master_public_key, recovery_wrapped_private_key, created_at)
       VALUES ('owner', 'Ada', 'dXNlcg', 'cHVibGlj', '{}', ?)`,
    )
      .bind(now)
      .run();
    await env.DB.prepare(
      `INSERT INTO sessions (id, token_hash, created_at, expires_at, last_seen_at) VALUES ('sess', ?, ?, ?, ?)`,
    )
      .bind(await sha256Hex(session), now, now + 60_000, now)
      .run();

    const before = await exports.default.fetch("https://notes.example.com/hello-world");
    expect(before.status).toBe(200);
    expect(await before.text()).toContain('<div class="brand">Blog</div>');

    const moved = await exports.default.fetch("https://notes.example.com/api/notes/note-1", {
      method: "PATCH",
      headers: {
        cookie: `d1notes_session=${session}`,
        origin: "https://notes.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({ collectionId: "col-personal" }),
    });
    expect(moved.status).toBe(200);

    const snapshot = await env.DB.prepare("SELECT collection_id FROM public_notes WHERE note_id = ?")
      .bind("note-1")
      .first<{ collection_id: string }>();
    expect(snapshot?.collection_id).toBe("col-personal");

    const after = await exports.default.fetch("https://notes.example.com/hello-world");
    expect(after.status).toBe(200);
    const body = await after.text();
    expect(body).toContain('<div class="brand">Personal</div>');
    expect(body).toContain('og:site_name" content="Personal"');
    expect(body).not.toContain('<div class="brand">Blog</div>');
  });
});
