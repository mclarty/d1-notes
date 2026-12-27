import { formatIso8601, formatUtcIsoDate } from "../shared/dates";
import { html } from "./http";
import { readInstanceSettings } from "./settings";

interface PublicNoteRow {
  note_id: string;
  collection_id: string;
  short_slug: string;
  title: string;
  markdown: string;
  html: string;
  excerpt: string;
  published_at: number;
  updated_at: number;
}

interface CollectionRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  public_enabled: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function layout(opts: {
  title: string;
  description: string;
  canonical: string;
  body: string;
  siteName: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}" />
  <link rel="canonical" href="${escapeHtml(opts.canonical)}" />
  <meta property="og:title" content="${escapeHtml(opts.title)}" />
  <meta property="og:description" content="${escapeHtml(opts.description)}" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${escapeHtml(opts.canonical)}" />
  <meta property="og:site_name" content="${escapeHtml(opts.siteName)}" />
  <meta name="twitter:card" content="summary" />
  <style>
    :root { color-scheme: light dark; --bg:#f6f3ee; --fg:#1c1917; --muted:#6b6258; --accent:#1f6f78; --card:#fffdf9; }
    @media (prefers-color-scheme: dark) {
      :root { --bg:#101418; --fg:#ece7df; --muted:#a39a90; --accent:#7dcdc8; --card:#181e24; }
    }
    * { box-sizing: border-box; }
    body { margin:0; font: 18px/1.65 "Iowan Old Style", Palatino, "Palatino Linotype", Georgia, serif; background:var(--bg); color:var(--fg); }
    main { max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    a { color: var(--accent); }
    header { margin-bottom: 2rem; }
    .brand { font: 600 0.85rem/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
    h1 { font-size: 2.2rem; line-height: 1.2; margin: .4rem 0 0; }
    .meta { color: var(--muted); font: 0.95rem/1.4 ui-sans-serif, system-ui, sans-serif; }
    article { background: var(--card); padding: 1.5rem; border-radius: 16px; }
    article img { max-width: 100%; height: auto; border-radius: 8px; }
    article pre { overflow:auto; padding: 1rem; border-radius: 8px; background: color-mix(in srgb, var(--fg) 8%, transparent); }
    article .table-scroll { display:block; width:100%; max-width:100%; overflow-x:auto; -webkit-overflow-scrolling:touch; margin: 0.9rem 0; }
    article table { width:max-content; min-width:100%; border-collapse:collapse; }
    article th, article td { border:1px solid color-mix(in srgb, var(--fg) 16%, transparent); padding:0.4rem 0.55rem; text-align:left; vertical-align:top; }
    article th[align="center"], article td[align="center"], article th[style*="text-align: center"], article td[style*="text-align: center"] { text-align:center; }
    article th[align="right"], article td[align="right"], article th[style*="text-align: right"], article td[style*="text-align: right"] { text-align:right; }
    article th { background: color-mix(in srgb, var(--fg) 8%, transparent); font-weight:650; }
    article tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--fg) 4%, transparent); }
    ul.notes { list-style: none; padding: 0; }
    ul.notes li { margin: 0 0 1rem; padding: 1rem 1.1rem; background: var(--card); border-radius: 14px; }
    ul.notes a { text-decoration: none; color: inherit; }
    ul.notes h2 { margin: 0 0 .35rem; font-size: 1.25rem; }
  </style>
</head>
<body>
  <main>${opts.body}</main>
</body>
</html>`;
}

export async function renderPublicNote(env: Env, request: Request, shortSlug: string, collectionSlug?: string): Promise<Response> {
  const note = await env.DB.prepare("SELECT * FROM public_notes WHERE short_slug = ?")
    .bind(shortSlug)
    .first<PublicNoteRow>();
  if (!note) return html("Not found", 404);
  const collection = await env.DB.prepare("SELECT * FROM collections WHERE id = ?")
    .bind(note.collection_id)
    .first<CollectionRow>();
  if (collectionSlug) {
    if (!collection || collection.slug !== collectionSlug || !collection.public_enabled) {
      return html("Not found", 404);
    }
  }
  const url = new URL(request.url);
  const canonical = `${url.origin}/${note.short_slug}`;
  const settings = await readInstanceSettings(env);
  const body = `
    <header>
      <div class="brand">${escapeHtml(collection?.name || settings.appName)}</div>
      <h1>${escapeHtml(note.title)}</h1>
      <p class="meta"><time datetime="${escapeHtml(formatIso8601(note.published_at))}" title="${escapeHtml(formatIso8601(note.published_at))}">${escapeHtml(formatUtcIsoDate(note.published_at))}</time></p>
    </header>
    <article>${note.html}</article>`;
  return html(
    layout({
      title: note.title,
      description: note.excerpt || note.title,
      canonical,
      body,
      siteName: collection?.name || settings.appName,
    }),
    200,
    { "cache-control": "public, max-age=60" },
  );
}

export async function renderCollectionHome(env: Env, request: Request, slug: string): Promise<Response> {
  const collection = await env.DB.prepare("SELECT * FROM collections WHERE slug = ?").bind(slug).first<CollectionRow>();
  if (!collection || !collection.public_enabled) return html("Not found", 404);
  const { results } = await env.DB.prepare(
    "SELECT short_slug, title, excerpt, published_at FROM public_notes WHERE collection_id = ? ORDER BY published_at DESC",
  )
    .bind(collection.id)
    .all<{ short_slug: string; title: string; excerpt: string; published_at: number }>();
  const items = (results ?? [])
    .map(
      (note) => `<li><a href="/${escapeHtml(note.short_slug)}"><h2>${escapeHtml(note.title)}</h2><p class="meta">${escapeHtml(note.excerpt || "")}</p></a></li>`,
    )
    .join("");
  const url = new URL(request.url);
  const settings = await readInstanceSettings(env);
  const body = `
    <header>
      <div class="brand">${escapeHtml(settings.appName)}</div>
      <h1>${escapeHtml(collection.name)}</h1>
      <p class="meta">${escapeHtml(collection.description || "")}</p>
    </header>
    <ul class="notes">${items || "<li class='meta'>No public notes yet.</li>"}</ul>`;
  return html(
    layout({
      title: collection.name,
      description: collection.description || collection.name,
      canonical: url.origin + "/",
      body,
      siteName: collection.name,
    }),
    200,
    { "cache-control": "public, max-age=60" },
  );
}

export async function renderPublicAttachment(env: Env, attachmentId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT * FROM public_attachments WHERE id = ?")
    .bind(attachmentId)
    .first<{ r2_key: string; content_type: string; filename: string }>();
  if (!row) return new Response("Not found", { status: 404 });
  const object = await env.ATTACHMENTS.get(row.r2_key);
  if (!object) return new Response("Not found", { status: 404 });
  return new Response(object.body, {
    headers: {
      "content-type": row.content_type,
      "content-disposition": `inline; filename="${row.filename.replace(/"/g, "")}"`,
      "cache-control": "public, max-age=300",
    },
  });
}
