/**
 * Standalone D1 Notes bot client.
 *
 * Write (zero stored plaintext):
 *   D1_NOTES_URL=https://notes.example.com D1_NOTES_TOKEN=d1n_... \
 *     npx tsx scripts/bot-client.ts write --collection paper-trail --title "Coffee" --markdown "Receipt" --tag receipt
 *
 * Read + local decrypt:
 *   D1_NOTES_URL=... D1_NOTES_TOKEN=... D1_NOTES_KEY_BUNDLE='{"collectionDeks":{...}}' \
 *     npx tsx scripts/bot-client.ts read --collection paper-trail
 */
import { decryptJson, unwrapKeyWithSecret, decodeSecretKey, type AesGcmBlob } from "../src/shared/crypto";
import { base64UrlToBytes } from "../src/shared/bytes";
import type { NoteEnvelope, NotePayload } from "../src/shared/types";

const baseUrl = (process.env.D1_NOTES_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const token = process.env.D1_NOTES_TOKEN || "";

function arg(name: string, fallback = ""): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
}

async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

async function decryptNote(
  note: { collectionId: string; ciphertext: string; iv: string; envelope: NoteEnvelope },
  bundle: { collectionDeks: Record<string, string>; collectionSecrets?: Record<string, string> },
): Promise<NotePayload> {
  const blob: AesGcmBlob = { iv: note.iv, ciphertext: note.ciphertext };
  if (note.envelope.kind === "dek") {
    const dek = base64UrlToBytes(bundle.collectionDeks[note.collectionId]!);
    return decryptJson<NotePayload>(dek, blob);
  }
  const secretB64 = bundle.collectionSecrets?.[note.collectionId];
  if (!secretB64) {
    throw new Error("KEM envelope requires collectionSecrets in the key bundle");
  }
  const noteKey = await unwrapKeyWithSecret(decodeSecretKey(secretB64), note.envelope.wrappedNoteKey);
  return decryptJson<NotePayload>(noteKey, blob);
}

async function main() {
  if (!token) throw new Error("Set D1_NOTES_TOKEN");
  const command = process.argv[2];
  if (command === "write") {
    const created = await request("/api/v1/notes", {
      method: "POST",
      body: JSON.stringify({
        collection: arg("collection", "paper-trail"),
        title: arg("title", "Untitled"),
        markdown: arg("markdown", ""),
        tags: arg("tag") ? [arg("tag")] : [],
      }),
    });
    console.log(JSON.stringify(created, null, 2));
    return;
  }
  if (command === "read") {
    const collection = arg("collection");
    const listed = await request(`/api/v1/notes${collection ? `?collection=${encodeURIComponent(collection)}` : ""}`);
    const bundleRaw = process.env.D1_NOTES_KEY_BUNDLE;
    if (!bundleRaw) {
      console.log(JSON.stringify(listed, null, 2));
      return;
    }
    const bundle = JSON.parse(bundleRaw) as { collectionDeks: Record<string, string>; collectionSecrets?: Record<string, string> };
    const decrypted = [];
    for (const note of listed.notes) {
      decrypted.push({ id: note.id, ...(await decryptNote(note, bundle)) });
    }
    console.log(JSON.stringify(decrypted, null, 2));
    return;
  }
  if (command === "collections") {
    console.log(JSON.stringify(await request("/api/v1/collections"), null, 2));
    return;
  }
  throw new Error("Usage: bot-client.ts write|read|collections");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
