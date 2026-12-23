import { isValidCollectionSlug, isValidShortSlug, normalizeSlug } from "../shared/routing";
import { hashApiToken, mintApiToken, parseScopes } from "../shared/tokens";
import type { NoteEnvelope, TokenScope } from "../shared/types";
import { error, id, json, now, readJson } from "./http";

interface CollectionRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  public_enabled: number;
  wrapped_dek: string;
  public_key: string;
  wrapped_private_key: string;
  created_at: number;
  updated_at: number;
}

interface NoteRow {
  id: string;
  collection_id: string;
  ciphertext: string;
  iv: string;
  envelope: string;
  short_slug: string | null;
  is_public: number;
  created_at: number;
  updated_at: number;
}

function mapCollection(row: CollectionRow) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    publicEnabled: Boolean(row.public_enabled),
    wrappedDek: JSON.parse(row.wrapped_dek),
    publicKey: row.public_key,
    wrappedPrivateKey: JSON.parse(row.wrapped_private_key),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapNote(row: NoteRow) {
  return {
    id: row.id,
    collectionId: row.collection_id,
    ciphertext: row.ciphertext,
    iv: row.iv,
    envelope: JSON.parse(row.envelope) as NoteEnvelope,
    shortSlug: row.short_slug,
    isPublic: Boolean(row.is_public),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function handleListCollections(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare("SELECT * FROM collections ORDER BY name ASC").all<CollectionRow>();
  return json({ collections: (results ?? []).map(mapCollection) });
}

export async function handleCreateCollection(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{
    name: string;
    slug?: string;
    description?: string;
    publicEnabled?: boolean;
    wrappedDek: unknown;
    publicKey: string;
    wrappedPrivateKey: unknown;
  }>(request);
  const name = body.name?.trim();
  if (!name) return error("Collection name is required");
  const slug = normalizeSlug(body.slug || name);
  if (!isValidCollectionSlug(slug)) return error("Invalid collection slug");
  const ts = now();
  const collectionId = id();
  try {
    await env.DB.prepare(
      `INSERT INTO collections (id, name, slug, description, public_enabled, wrapped_dek, public_key, wrapped_private_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        collectionId,
        name,
        slug,
        body.description ?? "",
        body.publicEnabled ? 1 : 0,
        JSON.stringify(body.wrappedDek),
        body.publicKey,
        JSON.stringify(body.wrappedPrivateKey),
        ts,
        ts,
      )
      .run();
  } catch {
    return error("Collection slug already exists", 409);
  }
  const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first<CollectionRow>();
  return json({ collection: mapCollection(row!) }, 201);
}

export async function handleUpdateCollection(request: Request, env: Env, collectionId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first<CollectionRow>();
  if (!existing) return error("Collection not found", 404);
  const body = await readJson<{
    name?: string;
    slug?: string;
    description?: string;
    publicEnabled?: boolean;
  }>(request);
  const name = body.name?.trim() || existing.name;
  const slug = body.slug ? normalizeSlug(body.slug) : existing.slug;
  if (!isValidCollectionSlug(slug)) return error("Invalid collection slug");
  const publicEnabled = body.publicEnabled === undefined ? existing.public_enabled : body.publicEnabled ? 1 : 0;
  await env.DB.prepare(
    `UPDATE collections SET name = ?, slug = ?, description = ?, public_enabled = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(name, slug, body.description ?? existing.description, publicEnabled, now(), collectionId)
    .run();
  if (!publicEnabled) {
    await env.DB.prepare("DELETE FROM public_notes WHERE collection_id = ?").bind(collectionId).run();
  }
  const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first<CollectionRow>();
  return json({ collection: mapCollection(row!) });
}

export async function handleListNotes(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const collectionId = url.searchParams.get("collectionId");
  const stmt = collectionId
    ? env.DB.prepare("SELECT * FROM notes WHERE collection_id = ? ORDER BY updated_at DESC").bind(collectionId)
    : env.DB.prepare("SELECT * FROM notes ORDER BY updated_at DESC");
  const { results } = await stmt.all<NoteRow>();
  return json({ notes: (results ?? []).map(mapNote) });
}

export async function handleGetNote(env: Env, noteId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<NoteRow>();
  if (!row) return error("Note not found", 404);
  const attachments = await env.DB.prepare("SELECT * FROM attachments WHERE note_id = ?").bind(noteId).all();
  return json({ note: mapNote(row), attachments: attachments.results ?? [] });
}

export async function handleCreateNote(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{
    collectionId: string;
    ciphertext: string;
    iv: string;
    envelope: NoteEnvelope;
    shortSlug?: string | null;
  }>(request);
  const collection = await env.DB.prepare("SELECT id FROM collections WHERE id = ?").bind(body.collectionId).first();
  if (!collection) return error("Collection not found", 404);
  const shortSlug = body.shortSlug ? normalizeSlug(body.shortSlug) : null;
  if (shortSlug && !isValidShortSlug(shortSlug)) return error("Invalid short slug");
  const ts = now();
  const noteId = id();
  try {
    await env.DB.prepare(
      `INSERT INTO notes (id, collection_id, ciphertext, iv, envelope, short_slug, is_public, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
      .bind(noteId, body.collectionId, body.ciphertext, body.iv, JSON.stringify(body.envelope), shortSlug, ts, ts)
      .run();
  } catch {
    return error("Short slug already exists", 409);
  }
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<NoteRow>();
  return json({ note: mapNote(row!) }, 201);
}

export async function handleUpdateNote(request: Request, env: Env, noteId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<NoteRow>();
  if (!existing) return error("Note not found", 404);
  const body = await readJson<{
    collectionId?: string;
    ciphertext?: string;
    iv?: string;
    envelope?: NoteEnvelope;
    shortSlug?: string | null;
  }>(request);
  const shortSlug =
    body.shortSlug === undefined ? existing.short_slug : body.shortSlug ? normalizeSlug(body.shortSlug) : null;
  if (shortSlug && !isValidShortSlug(shortSlug)) return error("Invalid short slug");
  const collectionId = body.collectionId ?? existing.collection_id;
  if (body.collectionId) {
    const collection = await env.DB.prepare("SELECT id FROM collections WHERE id = ?").bind(collectionId).first();
    if (!collection) return error("Collection not found", 404);
  }
  try {
    await env.DB.prepare(
      `UPDATE notes SET collection_id = ?, ciphertext = ?, iv = ?, envelope = ?, short_slug = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(
        collectionId,
        body.ciphertext ?? existing.ciphertext,
        body.iv ?? existing.iv,
        JSON.stringify(body.envelope ?? JSON.parse(existing.envelope)),
        shortSlug,
        now(),
        noteId,
      )
      .run();
  } catch {
    return error("Short slug already exists", 409);
  }
  if (existing.is_public) {
    await env.DB.prepare("UPDATE public_notes SET collection_id = ?, short_slug = ?, updated_at = ? WHERE note_id = ?")
      .bind(collectionId, shortSlug, now(), noteId)
      .run();
  }
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<NoteRow>();
  return json({ note: mapNote(row!) });
}

export async function handleDeleteNote(env: Env, noteId: string): Promise<Response> {
  const attachments = await env.DB.prepare("SELECT r2_key FROM attachments WHERE note_id = ?").bind(noteId).all<{ r2_key: string }>();
  for (const attachment of attachments.results ?? []) {
    await env.ATTACHMENTS.delete(attachment.r2_key);
  }
  const publicAttachments = await env.DB.prepare("SELECT r2_key FROM public_attachments WHERE note_id = ?")
    .bind(noteId)
    .all<{ r2_key: string }>();
  for (const attachment of publicAttachments.results ?? []) {
    await env.ATTACHMENTS.delete(attachment.r2_key);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM public_attachments WHERE note_id = ?").bind(noteId),
    env.DB.prepare("DELETE FROM public_notes WHERE note_id = ?").bind(noteId),
    env.DB.prepare("DELETE FROM attachments WHERE note_id = ?").bind(noteId),
    env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(noteId),
  ]);
  return json({ ok: true });
}

export async function handlePublishNote(request: Request, env: Env, noteId: string): Promise<Response> {
  const note = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<NoteRow>();
  if (!note) return error("Note not found", 404);
  const body = await readJson<{
    title: string;
    markdown: string;
    html: string;
    excerpt?: string;
    shortSlug?: string;
    attachments?: { id: string; filename: string; contentType: string; dataBase64: string }[];
  }>(request);
  const shortSlug = normalizeSlug(body.shortSlug || note.short_slug || body.title || noteId.slice(0, 8));
  if (!isValidShortSlug(shortSlug)) return error("Invalid short slug");
  const ts = now();
  try {
    await env.DB.prepare("UPDATE notes SET is_public = 1, short_slug = ?, updated_at = ? WHERE id = ?")
      .bind(shortSlug, ts, noteId)
      .run();
    await env.DB.prepare(
      `INSERT INTO public_notes (note_id, collection_id, short_slug, title, markdown, html, excerpt, published_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(note_id) DO UPDATE SET
         collection_id = excluded.collection_id,
         short_slug = excluded.short_slug,
         title = excluded.title,
         markdown = excluded.markdown,
         html = excluded.html,
         excerpt = excluded.excerpt,
         updated_at = excluded.updated_at`,
    )
      .bind(noteId, note.collection_id, shortSlug, body.title, body.markdown, body.html, body.excerpt ?? "", ts, ts)
      .run();
  } catch {
    return error("Short slug already exists", 409);
  }

  const previous = await env.DB.prepare("SELECT r2_key FROM public_attachments WHERE note_id = ?")
    .bind(noteId)
    .all<{ r2_key: string }>();
  for (const row of previous.results ?? []) await env.ATTACHMENTS.delete(row.r2_key);
  await env.DB.prepare("DELETE FROM public_attachments WHERE note_id = ?").bind(noteId).run();

  for (const attachment of body.attachments ?? []) {
    const bytes = Uint8Array.from(atob(attachment.dataBase64), (c) => c.charCodeAt(0));
    const r2Key = `public/${noteId}/${attachment.id}`;
    await env.ATTACHMENTS.put(r2Key, bytes, { httpMetadata: { contentType: attachment.contentType } });
    await env.DB.prepare(
      `INSERT INTO public_attachments (id, note_id, r2_key, filename, content_type, size) VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(attachment.id, noteId, r2Key, attachment.filename, attachment.contentType, bytes.length)
      .run();
  }

  return json({ ok: true, shortSlug, urlPath: `/${shortSlug}` });
}

export async function handleUnpublishNote(env: Env, noteId: string): Promise<Response> {
  const publicAttachments = await env.DB.prepare("SELECT r2_key FROM public_attachments WHERE note_id = ?")
    .bind(noteId)
    .all<{ r2_key: string }>();
  for (const attachment of publicAttachments.results ?? []) {
    await env.ATTACHMENTS.delete(attachment.r2_key);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM public_attachments WHERE note_id = ?").bind(noteId),
    env.DB.prepare("DELETE FROM public_notes WHERE note_id = ?").bind(noteId),
    env.DB.prepare("UPDATE notes SET is_public = 0, updated_at = ? WHERE id = ?").bind(now(), noteId),
  ]);
  return json({ ok: true });
}

export async function handleUploadAttachment(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const collectionId = String(form.get("collectionId") || "");
  const noteId = form.get("noteId") ? String(form.get("noteId")) : null;
  const filenameCiphertext = String(form.get("filenameCiphertext") || "");
  const filenameIv = String(form.get("filenameIv") || "");
  const contentType = String(form.get("contentType") || "application/octet-stream");
  const iv = String(form.get("iv") || "");
  const envelope = String(form.get("envelope") || "");
  const file = form.get("file");
  if (!collectionId || !filenameCiphertext || !iv || !envelope || !(file instanceof File)) {
    return error("Missing attachment fields");
  }
  const collection = await env.DB.prepare("SELECT id FROM collections WHERE id = ?").bind(collectionId).first();
  if (!collection) return error("Collection not found", 404);
  const attachmentId = id();
  const r2Key = `private/${collectionId}/${attachmentId}`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await env.ATTACHMENTS.put(r2Key, bytes, { httpMetadata: { contentType: "application/octet-stream" } });
  await env.DB.prepare(
    `INSERT INTO attachments (id, note_id, collection_id, r2_key, filename_ciphertext, filename_iv, content_type, size, iv, envelope, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(attachmentId, noteId, collectionId, r2Key, filenameCiphertext, filenameIv, contentType, bytes.length, iv, envelope, now())
    .run();
  return json({ id: attachmentId }, 201);
}

export async function handleGetAttachment(env: Env, attachmentId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT * FROM attachments WHERE id = ?").bind(attachmentId).first<{
    r2_key: string;
    filename_ciphertext: string;
    filename_iv: string;
    content_type: string;
    size: number;
    iv: string;
    envelope: string;
    collection_id: string;
    note_id: string | null;
  }>();
  if (!row) return error("Attachment not found", 404);
  const object = await env.ATTACHMENTS.get(row.r2_key);
  if (!object) return error("Attachment missing from storage", 404);
  const bytes = new Uint8Array(await object.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return json({
    id: attachmentId,
    collectionId: row.collection_id,
    noteId: row.note_id,
    filenameCiphertext: row.filename_ciphertext,
    filenameIv: row.filename_iv,
    contentType: row.content_type,
    size: row.size,
    iv: row.iv,
    envelope: JSON.parse(row.envelope),
    ciphertextBase64: btoa(binary),
  });
}

export async function handleListTokens(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    "SELECT id, name, scopes, collection_ids, created_at, last_used_at, revoked_at FROM api_tokens ORDER BY created_at DESC",
  ).all<{
    id: string;
    name: string;
    scopes: string;
    collection_ids: string | null;
    created_at: number;
    last_used_at: number | null;
    revoked_at: number | null;
  }>();
  return json({
    tokens: (results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      scopes: parseScopes(row.scopes),
      collectionIds: row.collection_ids ? (JSON.parse(row.collection_ids) as string[]) : null,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
    })),
  });
}

export async function handleCreateToken(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ name: string; scopes: TokenScope[]; collectionIds?: string[] | null }>(request);
  const name = body.name?.trim();
  if (!name) return error("Token name is required");
  const scopes = (body.scopes ?? []).filter((scope) => scope === "read" || scope === "write");
  if (scopes.length === 0) return error("Select at least one scope");
  const token = mintApiToken();
  const tokenId = id();
  await env.DB.prepare(
    `INSERT INTO api_tokens (id, name, token_hash, scopes, collection_ids, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      tokenId,
      name,
      await hashApiToken(token),
      JSON.stringify(scopes),
      body.collectionIds && body.collectionIds.length ? JSON.stringify(body.collectionIds) : null,
      now(),
    )
    .run();
  return json({ id: tokenId, token, name, scopes, collectionIds: body.collectionIds ?? null }, 201);
}

export async function handleRevokeToken(env: Env, tokenId: string): Promise<Response> {
  await env.DB.prepare("UPDATE api_tokens SET revoked_at = ? WHERE id = ?").bind(now(), tokenId).run();
  return json({ ok: true });
}

export async function handlePendingShare(env: Env, sessionId: string): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT id, payload FROM pending_shares WHERE session_id = ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(sessionId)
    .first<{ id: string; payload: string }>();
  if (!row) return json({ share: null });
  await env.DB.prepare("DELETE FROM pending_shares WHERE id = ?").bind(row.id).run();
  return json({ share: JSON.parse(row.payload) });
}

export async function storePendingShare(env: Env, sessionId: string, payload: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO pending_shares (id, session_id, payload, created_at) VALUES (?, ?, ?, ?)")
    .bind(id(), sessionId, JSON.stringify(payload), now())
    .run();
}
