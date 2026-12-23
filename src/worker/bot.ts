import { utf8 } from "../shared/bytes";
import {
  aesGcmEncrypt,
  decodePublicKey,
  encryptJson,
  generateDek,
  wrapKeyToPublic,
} from "../shared/crypto";
import { isValidShortSlug, normalizeSlug } from "../shared/routing";
import { hashApiToken, parseScopes, tokenAllows, tokenAllowsCollection } from "../shared/tokens";
import type { NoteEnvelopeKem, NotePayload, TokenScope } from "../shared/types";
import { error, id, json, now, readJson } from "./http";

interface TokenRow {
  id: string;
  scopes: string;
  collection_ids: string | null;
  revoked_at: number | null;
}

export interface AuthedToken {
  id: string;
  scopes: TokenScope[];
  collectionIds: string[] | null;
}

export async function authenticateBot(request: Request, env: Env): Promise<AuthedToken | Response> {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return error("Missing API token", 401);
  const row = await env.DB.prepare("SELECT id, scopes, collection_ids, revoked_at FROM api_tokens WHERE token_hash = ?")
    .bind(await hashApiToken(token))
    .first<TokenRow>();
  if (!row || row.revoked_at) return error("Invalid API token", 401);
  await env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(now(), row.id).run();
  return {
    id: row.id,
    scopes: parseScopes(row.scopes),
    collectionIds: row.collection_ids ? (JSON.parse(row.collection_ids) as string[]) : null,
  };
}

async function resolveCollection(env: Env, slugOrId: string) {
  return env.DB.prepare("SELECT * FROM collections WHERE id = ? OR slug = ?")
    .bind(slugOrId, slugOrId)
    .first<{
      id: string;
      slug: string;
      name: string;
      description: string;
      public_key: string;
      public_enabled: number;
    }>();
}

export async function handleBotListCollections(env: Env, token: AuthedToken): Promise<Response> {
  if (!tokenAllows(token.scopes, "read")) return error("Token lacks read scope", 403);
  const { results } = await env.DB.prepare(
    "SELECT id, name, slug, description, public_enabled, public_key, wrapped_dek FROM collections ORDER BY name ASC",
  ).all<{
    id: string;
    name: string;
    slug: string;
    description: string;
    public_enabled: number;
    public_key: string;
    wrapped_dek: string;
  }>();
  const collections = (results ?? [])
    .filter((row) => tokenAllowsCollection(token.collectionIds, row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      publicEnabled: Boolean(row.public_enabled),
      publicKey: row.public_key,
      wrappedDek: JSON.parse(row.wrapped_dek),
    }));
  return json({ collections });
}

export async function handleBotListNotes(request: Request, env: Env, token: AuthedToken): Promise<Response> {
  if (!tokenAllows(token.scopes, "read")) return error("Token lacks read scope", 403);
  const url = new URL(request.url);
  const collection = url.searchParams.get("collection");
  let collectionId: string | null = null;
  if (collection) {
    const row = await resolveCollection(env, collection);
    if (!row) return error("Collection not found", 404);
    if (!tokenAllowsCollection(token.collectionIds, row.id)) return error("Token is not scoped to this collection", 403);
    collectionId = row.id;
  }
  const stmt = collectionId
    ? env.DB.prepare("SELECT * FROM notes WHERE collection_id = ? ORDER BY updated_at DESC").bind(collectionId)
    : env.DB.prepare("SELECT * FROM notes ORDER BY updated_at DESC");
  const { results } = await stmt.all<{
    id: string;
    collection_id: string;
    ciphertext: string;
    iv: string;
    envelope: string;
    short_slug: string | null;
    is_public: number;
    created_at: number;
    updated_at: number;
  }>();
  const notes = (results ?? [])
    .filter((row) => tokenAllowsCollection(token.collectionIds, row.collection_id))
    .map((row) => ({
      id: row.id,
      collectionId: row.collection_id,
      ciphertext: row.ciphertext,
      iv: row.iv,
      envelope: JSON.parse(row.envelope),
      shortSlug: row.short_slug,
      isPublic: Boolean(row.is_public),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  return json({ notes });
}

export async function handleBotGetNote(env: Env, token: AuthedToken, noteId: string): Promise<Response> {
  if (!tokenAllows(token.scopes, "read")) return error("Token lacks read scope", 403);
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(noteId).first<{
    id: string;
    collection_id: string;
    ciphertext: string;
    iv: string;
    envelope: string;
    short_slug: string | null;
    is_public: number;
    created_at: number;
    updated_at: number;
  }>();
  if (!row) return error("Note not found", 404);
  if (!tokenAllowsCollection(token.collectionIds, row.collection_id)) {
    return error("Token is not scoped to this collection", 403);
  }
  return json({
    note: {
      id: row.id,
      collectionId: row.collection_id,
      ciphertext: row.ciphertext,
      iv: row.iv,
      envelope: JSON.parse(row.envelope),
      shortSlug: row.short_slug,
      isPublic: Boolean(row.is_public),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  });
}

export async function handleBotCreateNote(request: Request, env: Env, token: AuthedToken): Promise<Response> {
  if (!tokenAllows(token.scopes, "write")) return error("Token lacks write scope", 403);
  const body = await readJson<{
    collection: string;
    title?: string;
    markdown?: string;
    tags?: string[];
    shortSlug?: string;
    ciphertext?: string;
    iv?: string;
    envelope?: unknown;
  }>(request);
  const collection = await resolveCollection(env, body.collection);
  if (!collection) return error("Collection not found", 404);
  if (!tokenAllowsCollection(token.collectionIds, collection.id)) {
    return error("Token is not scoped to this collection", 403);
  }

  let ciphertext = body.ciphertext;
  let iv = body.iv;
  let envelope = body.envelope;
  if (!ciphertext || !iv || !envelope) {
    const payload: NotePayload = {
      title: body.title?.trim() || "Untitled",
      markdown: body.markdown ?? "",
      tags: body.tags ?? [],
    };
    const noteKey = generateDek();
    const blob = await encryptJson(noteKey, payload);
    const wrappedNoteKey = await wrapKeyToPublic(decodePublicKey(collection.public_key), noteKey);
    const kemEnvelope: NoteEnvelopeKem = {
      kind: "kem",
      alg: "AES-256-GCM",
      wrappedNoteKey,
      recipient: "collection",
    };
    ciphertext = blob.ciphertext;
    iv = blob.iv;
    envelope = kemEnvelope;
  }

  const shortSlug = body.shortSlug ? normalizeSlug(body.shortSlug) : null;
  if (shortSlug && !isValidShortSlug(shortSlug)) return error("Invalid short slug");
  const noteId = id();
  const ts = now();
  try {
    await env.DB.prepare(
      `INSERT INTO notes (id, collection_id, ciphertext, iv, envelope, short_slug, is_public, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
      .bind(noteId, collection.id, ciphertext, iv, JSON.stringify(envelope), shortSlug, ts, ts)
      .run();
  } catch {
    return error("Short slug already exists", 409);
  }
  return json({ id: noteId, collectionId: collection.id, shortSlug }, 201);
}

export async function handleBotUploadAttachment(request: Request, env: Env, token: AuthedToken): Promise<Response> {
  if (!tokenAllows(token.scopes, "write")) return error("Token lacks write scope", 403);
  const form = await request.formData();
  const collectionRef = String(form.get("collection") || "");
  const noteId = form.get("noteId") ? String(form.get("noteId")) : null;
  const file = form.get("file");
  if (!collectionRef || !(file instanceof File)) return error("collection and file are required");
  const collection = await resolveCollection(env, collectionRef);
  if (!collection) return error("Collection not found", 404);
  if (!tokenAllowsCollection(token.collectionIds, collection.id)) {
    return error("Token is not scoped to this collection", 403);
  }

  const plaintext = new Uint8Array(await file.arrayBuffer());
  const noteKey = generateDek();
  const blob = await aesGcmEncrypt(noteKey, plaintext);
  const filenameBlob = await aesGcmEncrypt(noteKey, utf8(file.name || "attachment"));
  const wrappedNoteKey = await wrapKeyToPublic(decodePublicKey(collection.public_key), noteKey);
  const envelope: NoteEnvelopeKem = {
    kind: "kem",
    alg: "AES-256-GCM",
    wrappedNoteKey,
    recipient: "collection",
  };
  const attachmentId = id();
  const r2Key = `private/${collection.id}/${attachmentId}`;
  await env.ATTACHMENTS.put(r2Key, base64UrlToBytesSafe(blob.ciphertext), {
    httpMetadata: { contentType: "application/octet-stream" },
  });
  await env.DB.prepare(
    `INSERT INTO attachments (id, note_id, collection_id, r2_key, filename_ciphertext, filename_iv, content_type, size, iv, envelope, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      attachmentId,
      noteId,
      collection.id,
      r2Key,
      filenameBlob.ciphertext,
      filenameBlob.iv,
      file.type || "application/octet-stream",
      plaintext.length,
      blob.iv,
      JSON.stringify(envelope),
      now(),
    )
    .run();
  return json({ id: attachmentId, noteId, collectionId: collection.id }, 201);
}

function base64UrlToBytesSafe(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
