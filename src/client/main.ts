import "./styles.css";
import "highlight.js/styles/github-dark.css";
import MiniSearch from "minisearch";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api } from "./api";
import { cacheNotes, readCachedNotes, type CachedNote } from "./idb";
import {
  createCollectionKeys,
  decryptAttachment,
  decryptNotePayload,
  encodePublicKey,
  encodeSecretKey,
  encryptAttachment,
  encryptNoteWithDek,
  generateHybridKeypair,
  loadMasterSecret,
  storeMasterSecret,
  unwrapCollectionDek,
  unwrapCollectionSecret,
} from "./keys";
import { excerptFromMarkdown, renderMarkdown } from "./markdown";
import {
  unwrapPrivateKeyWithPassphrase,
  wrapPrivateKeyWithPassphrase,
  wrapPrivateKeyWithPrf,
  type PassphraseWrap,
  type WrappedKey,
  type AesGcmBlob,
} from "../shared/crypto";
import { DEFAULT_COLLECTIONS, type NoteEnvelope, type NotePayload } from "../shared/types";
import { bytesToBase64, bytesToBase64Url, randomBytes, toArrayBuffer } from "../shared/bytes";

interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string;
  publicEnabled: boolean;
  wrappedDek: WrappedKey;
  publicKey: string;
  wrappedPrivateKey: AesGcmBlob;
}

interface NoteRecord {
  id: string;
  collectionId: string;
  ciphertext: string;
  iv: string;
  envelope: NoteEnvelope;
  shortSlug: string | null;
  isPublic: boolean;
  createdAt: number;
  updatedAt: number;
}

interface AppState {
  authenticated: boolean;
  needsSetup: boolean;
  displayName: string | null;
  masterPublicKey: string | null;
  masterSecret: Uint8Array | null;
  collections: Collection[];
  notes: NoteRecord[];
  decrypted: Map<string, CachedNote>;
  collectionDeks: Map<string, Uint8Array>;
  collectionSecrets: Map<string, Uint8Array>;
  selectedCollectionId: string | "all";
  selectedTag: string | null;
  selectedNoteId: string | null;
  query: string;
  view: "notes" | "settings" | "ios-share";
  preview: boolean;
  draftTitle: string;
  draftMarkdown: string;
  draftTags: string;
  draftSlug: string;
  status: string;
}

const state: AppState = {
  authenticated: false,
  needsSetup: false,
  displayName: null,
  masterPublicKey: null,
  masterSecret: null,
  collections: [],
  notes: [],
  decrypted: new Map(),
  collectionDeks: new Map(),
  collectionSecrets: new Map(),
  selectedCollectionId: "all",
  selectedTag: null,
  selectedNoteId: null,
  query: "",
  view: "notes",
  preview: false,
  draftTitle: "",
  draftMarkdown: "",
  draftTags: "",
  draftSlug: "",
  status: "",
};

const root = document.querySelector<HTMLDivElement>("#app")!;

function $(html: string): string {
  return html;
}

function setStatus(message: string) {
  state.status = message;
  const el = document.querySelector(".status");
  if (el) el.textContent = message;
}

async function boot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }
  const session = await api<{ authenticated: boolean; needsSetup: boolean; displayName: string | null; masterPublicKey: string | null }>(
    "/api/auth/session",
  );
  state.authenticated = session.authenticated;
  state.needsSetup = session.needsSetup;
  state.displayName = session.displayName;
  state.masterPublicKey = session.masterPublicKey;
  if (session.authenticated) {
    state.masterSecret = await loadMasterSecret();
    if (!state.masterSecret) {
      renderUnlock();
      return;
    }
    await loadWorkspace();
  }
  render();
  if (new URLSearchParams(location.search).get("shared") === "1") {
    await consumeShare();
  }
}

async function loadWorkspace() {
  const [{ collections }, { notes }] = await Promise.all([
    api<{ collections: Collection[] }>("/api/collections"),
    api<{ notes: NoteRecord[] }>("/api/notes"),
  ]);
  state.collections = collections;
  state.notes = notes;
  await unlockCollections();
  await decryptAllNotes();
}

async function unlockCollections() {
  if (!state.masterSecret) return;
  state.collectionDeks.clear();
  state.collectionSecrets.clear();
  for (const collection of state.collections) {
    const dek = await unwrapCollectionDek(state.masterSecret, collection.wrappedDek);
    const secret = await unwrapCollectionSecret(dek, collection.wrappedPrivateKey);
    state.collectionDeks.set(collection.id, dek);
    state.collectionSecrets.set(collection.id, secret);
  }
}

async function decryptAllNotes() {
  if (!state.masterSecret) return;
  const decrypted: CachedNote[] = [];
  state.decrypted.clear();
  for (const note of state.notes) {
    const dek = state.collectionDeks.get(note.collectionId);
    const secret = state.collectionSecrets.get(note.collectionId);
    if (!dek || !secret) continue;
    try {
      const payload = await decryptNotePayload(
        note.envelope,
        { iv: note.iv, ciphertext: note.ciphertext },
        dek,
        secret,
        state.masterSecret,
      );
      const cached: CachedNote = {
        id: note.id,
        collectionId: note.collectionId,
        title: payload.title,
        markdown: payload.markdown,
        tags: payload.tags,
        shortSlug: note.shortSlug,
        isPublic: note.isPublic,
        updatedAt: note.updatedAt,
      };
      decrypted.push(cached);
      state.decrypted.set(note.id, cached);
    } catch {
      // Leave undecryptable notes out of the local cache.
    }
  }
  await cacheNotes(decrypted);
}

function searchNotes(notes: CachedNote[], query: string): CachedNote[] {
  if (!query.trim()) return notes;
  const mini = new MiniSearch<CachedNote>({
    fields: ["title", "markdown", "tags"],
    storeFields: ["id"],
    searchOptions: { prefix: true, fuzzy: 0.2 },
  });
  mini.addAll(notes);
  const ids = new Set(mini.search(query).map((hit) => hit.id));
  return notes.filter((note) => ids.has(note.id));
}

function visibleNotes(): CachedNote[] {
  let notes = [...state.decrypted.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  if (state.selectedCollectionId !== "all") {
    notes = notes.filter((note) => note.collectionId === state.selectedCollectionId);
  }
  if (state.selectedTag) notes = notes.filter((note) => note.tags.includes(state.selectedTag!));
  return searchNotes(notes, state.query);
}

function allTags(): string[] {
  const tags = new Set<string>();
  for (const note of state.decrypted.values()) note.tags.forEach((tag) => tags.add(tag));
  return [...tags].sort();
}

function currentNote(): CachedNote | undefined {
  return state.selectedNoteId ? state.decrypted.get(state.selectedNoteId) : undefined;
}

function render() {
  if (state.needsSetup) return renderSetup();
  if (!state.authenticated) return renderLogin();
  if (!state.masterSecret) return renderUnlock();
  if (state.view === "settings") return renderSettings();
  if (state.view === "ios-share") return renderIosShare();
  renderApp();
}

function renderSetup() {
  root.innerHTML = `
    <main class="auth-shell">
      <form class="auth-card" id="setupForm">
        <p class="eyebrow">D1 Notes</p>
        <h1>Create your vault</h1>
        <p>First-run setup registers your passkey, generates a post-quantum master key in this browser, and wraps a recovery copy with a passphrase.</p>
        <label>Display name <input id="displayName" name="displayName" value="Nick" autocomplete="username" /></label>
        <label>Recovery passphrase <input id="passphrase" name="passphrase" type="password" autocomplete="new-password" /></label>
        <label>Confirm passphrase <input id="passphrase2" name="passphrase2" type="password" autocomplete="new-password" /></label>
        <button id="setupBtn" class="primary" type="submit">Create passkey and vault</button>
        <p class="status" role="alert">${state.status}</p>
      </form>
    </main>`;
  document.querySelector("#setupForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void runSetup();
  });
}

async function runSetup() {
  const displayName = (document.querySelector("#displayName") as HTMLInputElement).value.trim() || "Nick";
  const passphrase = (document.querySelector("#passphrase") as HTMLInputElement).value;
  const confirm = (document.querySelector("#passphrase2") as HTMLInputElement).value;
  if (passphrase.length < 12) return setStatus("Use a recovery passphrase of at least 12 characters.");
  if (passphrase !== confirm) return setStatus("Passphrases do not match.");
  try {
    setStatus("Waiting for passkey…");
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/setup/register/options", {
      method: "POST",
      body: JSON.stringify({ displayName }),
    });
    const attestation = await startRegistration({ optionsJSON: options as never });
    const master = generateHybridKeypair();
    const wrapped = await wrapPrivateKeyWithPassphrase(master.secretKey, passphrase);
    await api("/api/setup/complete", {
      method: "POST",
      body: JSON.stringify({
        challengeId,
        attestation,
        masterPublicKey: encodePublicKey(master.publicKey),
        recoveryWrappedPrivateKey: wrapped,
        passkeyName: "Primary passkey",
      }),
    });
    await storeMasterSecret(master.secretKey);
    downloadRecovery(master.secretKey, wrapped);
    state.authenticated = true;
    state.needsSetup = false;
    state.masterSecret = master.secretKey;
    state.masterPublicKey = encodePublicKey(master.publicKey);
    await seedDefaultCollections(master.publicKey, master.secretKey);
    await maybeStorePrf(attestation.id, master.secretKey);
    await loadWorkspace();
    state.status = "";
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Setup failed");
  }
}

async function seedDefaultCollections(masterPublic: Uint8Array, masterSecret: Uint8Array) {
  for (const item of DEFAULT_COLLECTIONS) {
    const keys = await createCollectionKeys(masterPublic);
    await api("/api/collections", {
      method: "POST",
      body: JSON.stringify({
        name: item.name,
        slug: item.slug,
        description: item.description,
        publicEnabled: item.slug === "blog",
        wrappedDek: keys.wrappedDek,
        publicKey: keys.publicKey,
        wrappedPrivateKey: keys.wrappedPrivateKey,
      }),
    });
    void masterSecret;
  }
}

function downloadRecovery(secretKey: Uint8Array, wrapped: PassphraseWrap) {
  const blob = new Blob(
    [JSON.stringify({ app: "D1 Notes", secretKey: encodeSecretKey(secretKey), wrapped }, null, 2)],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "d1-notes-recovery.json";
  a.click();
  URL.revokeObjectURL(url);
}

function renderLogin() {
  root.innerHTML = `
    <main class="auth-shell">
      <section class="auth-card">
        <p class="eyebrow">D1 Notes</p>
        <h1>Unlock with a passkey</h1>
        <p>This vault stays on your Cloudflare account. Notes are decrypted only in your browser.</p>
        <button id="loginBtn" class="primary">Sign in with passkey</button>
        <p class="status">${state.status}</p>
      </section>
    </main>`;
  document.querySelector("#loginBtn")?.addEventListener("click", () => void runLogin());
}

async function runLogin() {
  try {
    setStatus("Waiting for passkey…");
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/auth/login/options", {
      method: "POST",
      body: "{}",
    });
    const assertion = await startAuthentication({ optionsJSON: options as never });
    await api("/api/auth/login/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId, assertion }),
    });
    state.authenticated = true;
    state.masterSecret = await loadMasterSecret();
    if (!state.masterSecret) {
      await tryPrfUnlock(assertion as { id: string; clientExtensionResults?: { prf?: { results?: { first?: BufferSource } } } });
    }
    if (!state.masterSecret) {
      renderUnlock();
      return;
    }
    await loadWorkspace();
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Login failed");
  }
}

async function tryPrfUnlock(assertion: { id: string; clientExtensionResults?: { prf?: { results?: { first?: BufferSource } } } }) {
  const first = assertion.clientExtensionResults?.prf?.results?.first;
  if (!first) return;
  const prfBytes = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  try {
    const wrap = await api<{ wrappedPrivateKey: AesGcmBlob; salt: string }>(`/api/keys/prf/${assertion.id}`);
    const { unwrapPrivateKeyWithPrf } = await import("../shared/crypto");
    const { base64UrlToBytes } = await import("../shared/bytes");
    const secret = await unwrapPrivateKeyWithPrf(wrap.wrappedPrivateKey, prfBytes, base64UrlToBytes(wrap.salt));
    await storeMasterSecret(secret);
    state.masterSecret = secret;
  } catch {
    // PRF wrap is optional.
  }
}

async function maybeStorePrf(credentialId: string, secret: Uint8Array) {
  // PRF output is not available from startRegistration in every browser; skip silently.
  void credentialId;
  void secret;
  void wrapPrivateKeyWithPrf;
  void randomBytes;
  void bytesToBase64Url;
}

function renderUnlock() {
  root.innerHTML = `
    <main class="auth-shell">
      <section class="auth-card">
        <p class="eyebrow">D1 Notes</p>
        <h1>Unlock encryption keys</h1>
        <p>This device is signed in, but the master private key is not stored here yet. Enter your recovery passphrase or paste a recovery file.</p>
        <label>Recovery passphrase <input id="unlockPass" type="password" /></label>
        <button id="unlockBtn" class="primary">Unlock vault</button>
        <label>Recovery file <input id="recoveryFile" type="file" accept="application/json" /></label>
        <p class="status">${state.status}</p>
      </section>
    </main>`;
  document.querySelector("#unlockBtn")?.addEventListener("click", () => void runUnlock());
  document.querySelector("#recoveryFile")?.addEventListener("change", (event) => void runRecoveryFile(event));
}

async function runUnlock() {
  const passphrase = (document.querySelector("#unlockPass") as HTMLInputElement).value;
  try {
    const material = await api<{ recoveryWrappedPrivateKey: PassphraseWrap }>("/api/keys/recovery");
    const secret = await unwrapPrivateKeyWithPassphrase(material.recoveryWrappedPrivateKey, passphrase);
    await storeMasterSecret(secret);
    state.masterSecret = secret;
    await loadWorkspace();
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not unlock");
  }
}

async function runRecoveryFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text()) as { secretKey: string };
    const { decodeSecretKey } = await import("./keys");
    const secret = decodeSecretKey(parsed.secretKey);
    await storeMasterSecret(secret);
    state.masterSecret = secret;
    await loadWorkspace();
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Invalid recovery file");
  }
}

function renderApp() {
  const notes = visibleNotes();
  const selected = currentNote();
  const collectionOptions = state.collections
    .map((collection) => `<option value="${collection.id}" ${selected?.collectionId === collection.id ? "selected" : ""}>${escapeHtml(collection.name)}</option>`)
    .join("");
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand-row">
          <strong>D1 Notes</strong>
          <button id="settingsBtn" class="ghost">Settings</button>
        </div>
        <input id="search" class="search" placeholder="Search notes" value="${escapeAttr(state.query)}" />
        <nav>
          <button class="nav-item ${state.selectedCollectionId === "all" ? "active" : ""}" data-collection="all">All notes</button>
          ${state.collections
            .map(
              (collection) =>
                `<button class="nav-item ${state.selectedCollectionId === collection.id ? "active" : ""}" data-collection="${collection.id}">${escapeHtml(collection.name)}</button>`,
            )
            .join("")}
        </nav>
        <div class="tags">
          ${allTags()
            .map((tag) => `<button class="tag ${state.selectedTag === tag ? "active" : ""}" data-tag="${escapeAttr(tag)}">#${escapeHtml(tag)}</button>`)
            .join("")}
        </div>
        <button id="newNoteBtn" class="primary full">New note</button>
      </aside>
      <section class="list">
        ${notes
          .map(
            (note) => `
          <button class="note-row ${state.selectedNoteId === note.id ? "active" : ""}" data-note="${note.id}">
            <strong>${escapeHtml(note.title || "Untitled")}</strong>
            <span>${escapeHtml(note.markdown.replace(/\s+/g, " ").slice(0, 90))}</span>
          </button>`,
          )
          .join("") || `<p class="empty">No notes yet.</p>`}
      </section>
      <section class="editor">
        ${
          selected || state.selectedNoteId === "new"
            ? `
          <div class="editor-toolbar">
            <select id="noteCollection">${collectionOptions}</select>
            <input id="noteSlug" placeholder="short-url" value="${escapeAttr(state.draftSlug)}" />
            <button id="previewBtn" class="ghost">${state.preview ? "Edit" : "Preview"}</button>
            <button id="saveBtn" class="primary">Save</button>
            <button id="publishBtn" class="ghost">${selected?.isPublic ? "Unpublish" : "Publish"}</button>
            <button id="deleteBtn" class="ghost">Delete</button>
          </div>
          <input id="noteTitle" class="title" placeholder="Title" value="${escapeAttr(state.draftTitle)}" />
          <input id="noteTags" placeholder="tags, comma separated" value="${escapeAttr(state.draftTags)}" />
          ${
            state.preview
              ? `<article class="preview markdown">${renderMarkdown(state.draftMarkdown)}</article>`
              : `<textarea id="noteBody" placeholder="Write GitHub Flavored Markdown…">${escapeHtml(state.draftMarkdown)}</textarea>`
          }
          <label class="attach">Attach file <input id="fileInput" type="file" /></label>
        `
            : `<div class="empty-editor"><h2>Select a note</h2><p>Private notes stay encrypted in D1. Search runs locally after decrypt.</p></div>`
        }
        <p class="status">${state.status}</p>
      </section>
    </div>`;

  document.querySelector("#search")?.addEventListener("input", (event) => {
    state.query = (event.target as HTMLInputElement).value;
    render();
    (document.querySelector("#search") as HTMLInputElement).focus();
  });
  document.querySelectorAll("[data-collection]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedCollectionId = (button as HTMLElement).dataset.collection as string;
      render();
    });
  });
  document.querySelectorAll("[data-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      const tag = (button as HTMLElement).dataset.tag!;
      state.selectedTag = state.selectedTag === tag ? null : tag;
      render();
    });
  });
  document.querySelectorAll("[data-note]").forEach((button) => {
    button.addEventListener("click", () => selectNote((button as HTMLElement).dataset.note!));
  });
  document.querySelector("#newNoteBtn")?.addEventListener("click", () => startNewNote());
  document.querySelector("#settingsBtn")?.addEventListener("click", () => {
    state.view = "settings";
    render();
  });
  document.querySelector("#saveBtn")?.addEventListener("click", () => void saveNote());
  document.querySelector("#previewBtn")?.addEventListener("click", () => {
    syncDraftFromDom();
    state.preview = !state.preview;
    render();
  });
  document.querySelector("#publishBtn")?.addEventListener("click", () => void togglePublish());
  document.querySelector("#deleteBtn")?.addEventListener("click", () => void deleteNote());
  document.querySelector("#fileInput")?.addEventListener("change", (event) => void attachFile(event));
}

function selectNote(id: string) {
  const note = state.decrypted.get(id);
  if (!note) return;
  state.selectedNoteId = id;
  state.draftTitle = note.title;
  state.draftMarkdown = note.markdown;
  state.draftTags = note.tags.join(", ");
  state.draftSlug = note.shortSlug ?? "";
  state.preview = false;
  render();
}

function startNewNote() {
  state.selectedNoteId = "new";
  state.draftTitle = "";
  state.draftMarkdown = "";
  state.draftTags = "";
  state.draftSlug = "";
  state.preview = false;
  if (state.selectedCollectionId === "all" && state.collections[0]) {
    state.selectedCollectionId = state.collections[0].id;
  }
  render();
}

function syncDraftFromDom() {
  const title = document.querySelector("#noteTitle") as HTMLInputElement | null;
  const body = document.querySelector("#noteBody") as HTMLTextAreaElement | null;
  const tags = document.querySelector("#noteTags") as HTMLInputElement | null;
  const slug = document.querySelector("#noteSlug") as HTMLInputElement | null;
  if (title) state.draftTitle = title.value;
  if (body) state.draftMarkdown = body.value;
  if (tags) state.draftTags = tags.value;
  if (slug) state.draftSlug = slug.value;
}

async function saveNote() {
  syncDraftFromDom();
  const collectionId =
    (document.querySelector("#noteCollection") as HTMLSelectElement | null)?.value ||
    (state.selectedCollectionId === "all" ? state.collections[0]?.id : state.selectedCollectionId);
  if (!collectionId) return setStatus("Create a collection first.");
  const dek = state.collectionDeks.get(collectionId);
  if (!dek) return setStatus("Collection key unavailable.");
  const payload: NotePayload = {
    title: state.draftTitle.trim() || "Untitled",
    markdown: state.draftMarkdown,
    tags: state.draftTags
      .split(",")
      .map((tag) => tag.trim().replace(/^#/, ""))
      .filter(Boolean),
  };
  const encrypted = await encryptNoteWithDek(dek, payload);
  try {
    if (state.selectedNoteId === "new") {
      const { note } = await api<{ note: NoteRecord }>("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          collectionId,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          envelope: encrypted.envelope,
          shortSlug: state.draftSlug || null,
        }),
      });
      state.selectedNoteId = note.id;
    } else if (state.selectedNoteId) {
      await api(`/api/notes/${state.selectedNoteId}`, {
        method: "PATCH",
        body: JSON.stringify({
          collectionId,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          envelope: encrypted.envelope,
          shortSlug: state.draftSlug || null,
        }),
      });
    }
    await loadWorkspace();
    if (state.selectedNoteId) selectNote(state.selectedNoteId);
    setStatus("Saved");
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Save failed");
  }
}

async function togglePublish() {
  if (!state.selectedNoteId || state.selectedNoteId === "new") return setStatus("Save the note first.");
  const note = state.notes.find((item) => item.id === state.selectedNoteId);
  if (!note) return;
  try {
    if (note.isPublic) {
      await api(`/api/notes/${note.id}/unpublish`, { method: "POST", body: "{}" });
    } else {
      syncDraftFromDom();
      await api(`/api/notes/${note.id}/publish`, {
        method: "POST",
        body: JSON.stringify({
          title: state.draftTitle || "Untitled",
          markdown: state.draftMarkdown,
          html: renderMarkdown(state.draftMarkdown),
          excerpt: excerptFromMarkdown(state.draftMarkdown),
          shortSlug: state.draftSlug || undefined,
        }),
      });
    }
    await loadWorkspace();
    selectNote(note.id);
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Publish failed");
  }
}

async function deleteNote() {
  if (!state.selectedNoteId || state.selectedNoteId === "new") return;
  if (!confirm("Delete this note?")) return;
  await api(`/api/notes/${state.selectedNoteId}`, { method: "DELETE" });
  state.selectedNoteId = null;
  await loadWorkspace();
  render();
}

async function attachFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || !state.selectedNoteId || state.selectedNoteId === "new") return setStatus("Save the note before attaching files.");
  const note = state.notes.find((item) => item.id === state.selectedNoteId);
  if (!note) return;
  const dek = state.collectionDeks.get(note.collectionId);
  if (!dek) return;
  const encrypted = await encryptAttachment(dek, new Uint8Array(await file.arrayBuffer()), file.name);
  const form = new FormData();
  form.set("collectionId", note.collectionId);
  form.set("noteId", note.id);
  form.set("filenameCiphertext", encrypted.nameBlob.ciphertext);
  form.set("filenameIv", encrypted.nameBlob.iv);
  form.set("contentType", file.type || "application/octet-stream");
  form.set("iv", encrypted.fileBlob.iv);
  form.set("envelope", JSON.stringify(encrypted.envelope));
  form.set("file", new File([toArrayBuffer(base64UrlToBytes(encrypted.fileBlob.ciphertext))], "blob.bin"));
  const { id } = await api<{ id: string }>("/api/attachments", { method: "POST", body: form });
  syncDraftFromDom();
  const isImage = file.type.startsWith("image/");
  state.draftMarkdown += isImage ? `\n\n![${file.name}](/api/attachments/${id})\n` : `\n\n[${file.name}](/api/attachments/${id})\n`;
  await saveNote();
}

function renderSettings() {
  root.innerHTML = `
    <main class="settings">
      <header class="brand-row">
        <button id="backBtn" class="ghost">Back</button>
        <strong>Settings</strong>
        <button id="logoutBtn" class="ghost">Log out</button>
      </header>
      <section>
        <h2>Collections</h2>
        ${state.collections
          .map(
            (collection) => `
          <form class="collection-form" data-id="${collection.id}">
            <input name="name" value="${escapeAttr(collection.name)}" />
            <input name="slug" value="${escapeAttr(collection.slug)}" />
            <input name="description" value="${escapeAttr(collection.description)}" />
            <label><input type="checkbox" name="publicEnabled" ${collection.publicEnabled ? "checked" : ""} /> Public subdomain</label>
            <button class="primary" type="submit">Save</button>
          </form>`,
          )
          .join("")}
        <form id="newCollection" class="collection-form">
          <input name="name" placeholder="New collection" />
          <button class="primary" type="submit">Add collection</button>
        </form>
      </section>
      <section>
        <h2>API tokens</h2>
        <form id="tokenForm" class="collection-form">
          <input name="name" placeholder="Token name" />
          <label><input type="checkbox" name="read" checked /> read</label>
          <label><input type="checkbox" name="write" /> write</label>
          <select name="collectionId">
            <option value="">All collections</option>
            ${state.collections.map((collection) => `<option value="${collection.id}">${escapeHtml(collection.name)}</option>`).join("")}
          </select>
          <button class="primary" type="submit">Create token</button>
        </form>
        <pre id="tokenOut" class="token-out"></pre>
        <div id="tokenList"></div>
      </section>
      <section>
        <h2>Passkeys</h2>
        <button id="addPasskeyBtn" class="primary">Add a passkey</button>
        <div id="passkeyList"></div>
      </section>
      <section>
        <h2>iPhone Share Sheet</h2>
        <p>iOS Safari cannot use the PWA share target. Use the Shortcut guide instead.</p>
        <button id="iosBtn" class="ghost">Open iOS Share Sheet Setup</button>
      </section>
      <p class="status">${state.status}</p>
    </main>`;
  document.querySelector("#backBtn")?.addEventListener("click", () => {
    state.view = "notes";
    render();
  });
  document.querySelector("#logoutBtn")?.addEventListener("click", () => void logout());
  document.querySelector("#iosBtn")?.addEventListener("click", () => {
    state.view = "ios-share";
    render();
  });
  document.querySelector("#addPasskeyBtn")?.addEventListener("click", () => void addPasskey());
  document.querySelector("#newCollection")?.addEventListener("submit", (event) => void createCollection(event));
  document.querySelectorAll(".collection-form[data-id]").forEach((form) => {
    form.addEventListener("submit", (event) => void saveCollection(event));
  });
  document.querySelector("#tokenForm")?.addEventListener("submit", (event) => void createToken(event));
  void refreshSettingsLists();
}

async function refreshSettingsLists() {
  const tokens = await api<{ tokens: { id: string; name: string; scopes: string[]; lastUsedAt: number | null; revokedAt: number | null }[] }>(
    "/api/tokens",
  );
  const list = document.querySelector("#tokenList");
  if (list) {
    list.innerHTML = tokens.tokens
      .map(
        (token) =>
          `<div class="token-row"><span>${escapeHtml(token.name)} · ${token.scopes.join("+")} · last used ${token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "never"} ${token.revokedAt ? "· revoked" : ""}</span>${token.revokedAt ? "" : `<button data-revoke="${token.id}">Revoke</button>`}</div>`,
      )
      .join("");
    list.querySelectorAll("[data-revoke]").forEach((button) => {
      button.addEventListener("click", async () => {
        await api(`/api/tokens/${(button as HTMLElement).dataset.revoke}`, { method: "DELETE" });
        await refreshSettingsLists();
      });
    });
  }
  const passkeys = await api<{ passkeys: { id: string; name: string }[] }>("/api/auth/passkeys");
  const passkeyList = document.querySelector("#passkeyList");
  if (passkeyList) {
    passkeyList.innerHTML = passkeys.passkeys.map((passkey) => `<div class="token-row">${escapeHtml(passkey.name || passkey.id)}</div>`).join("");
  }
}

async function saveCollection(event: Event) {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const id = form.dataset.id!;
  const data = new FormData(form);
  await api(`/api/collections/${id}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: data.get("name"),
      slug: data.get("slug"),
      description: data.get("description"),
      publicEnabled: data.get("publicEnabled") === "on",
    }),
  });
  await loadWorkspace();
  render();
}

async function createCollection(event: Event) {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const name = String(new FormData(form).get("name") || "").trim();
  if (!name || !state.masterPublicKey) return;
  const keys = await createCollectionKeys(base64UrlToBytes(state.masterPublicKey));
  await api("/api/collections", {
    method: "POST",
    body: JSON.stringify({
      name,
      wrappedDek: keys.wrappedDek,
      publicKey: keys.publicKey,
      wrappedPrivateKey: keys.wrappedPrivateKey,
    }),
  });
  await loadWorkspace();
  render();
}

async function createToken(event: Event) {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  const scopes = [];
  if (data.get("read")) scopes.push("read");
  if (data.get("write")) scopes.push("write");
  const collectionId = String(data.get("collectionId") || "");
  const created = await api<{ token: string; collectionIds: string[] | null }>("/api/tokens", {
    method: "POST",
    body: JSON.stringify({
      name: data.get("name"),
      scopes,
      collectionIds: collectionId ? [collectionId] : null,
    }),
  });
  let bundle = "";
  if (scopes.includes("read") && state.masterSecret) {
    const collections = collectionId ? state.collections.filter((item) => item.id === collectionId) : state.collections;
    const keys: Record<string, string> = {};
    for (const collection of collections) {
      const dek = state.collectionDeks.get(collection.id);
      if (dek) keys[collection.id] = bytesToBase64Url(dek);
    }
    bundle = `\n\nOne-time scoped decryption bundle (store with the bot, never in D1):\n${JSON.stringify({ collectionDeks: keys }, null, 2)}`;
  }
  const out = document.querySelector("#tokenOut");
  if (out) out.textContent = `Copy this token now. It will not be shown again:\n${created.token}${bundle}`;
  await refreshSettingsLists();
}

async function addPasskey() {
  try {
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/auth/register/options", {
      method: "POST",
      body: "{}",
    });
    const attestation = await startRegistration({ optionsJSON: options as never });
    await api("/api/auth/register/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId, attestation, name: "Additional passkey" }),
    });
    await refreshSettingsLists();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not add passkey");
  }
}

function renderIosShare() {
  root.innerHTML = `
    <main class="settings">
      <header class="brand-row">
        <button id="backBtn" class="ghost">Back</button>
        <strong>iOS Share Sheet Setup</strong>
      </header>
      <ol class="guide">
        <li>In D1 Notes Settings, mint a <strong>write</strong> API token. Copy it once.</li>
        <li>Open the Shortcuts app on iPhone and create a shortcut named <strong>Save to D1 Notes</strong>.</li>
        <li>Enable <strong>Show in Share Sheet</strong> and accept Text, URLs, and Files.</li>
        <li>Add action <strong>Get Contents of URL</strong>:
          <ul>
            <li>URL: <code>https://notes.mclarty.me/api/v1/notes</code></li>
            <li>Method: POST</li>
            <li>Headers: <code>Authorization: Bearer YOUR_TOKEN</code> and <code>Content-Type: application/json</code></li>
            <li>JSON body: <code>collection</code> = <code>paper-trail</code>, <code>title</code> = Shortcut Input name or “Shared”, <code>markdown</code> = Shortcut Input, <code>tags</code> = receipt if it is a receipt.</li>
          </ul>
        </li>
        <li>If the share includes a file, add a second <strong>Get Contents of URL</strong> to <code>https://notes.mclarty.me/api/v1/attachments</code> as multipart form with <code>collection</code> and <code>file</code>.</li>
        <li>Save. From Safari, Photos, or Mail, tap Share → Save to D1 Notes.</li>
      </ol>
      <p>The Worker encrypts the inbound markdown with the collection public key before storing it, so D1 never keeps plaintext.</p>
    </main>`;
  document.querySelector("#backBtn")?.addEventListener("click", () => {
    state.view = "settings";
    render();
  });
}

async function consumeShare() {
  const { share } = await api<{ share: { title: string; text: string; url: string; files: { name: string; type: string; dataBase64: string }[] } | null }>(
    "/api/share/pending",
  );
  if (!share) return;
  startNewNote();
  state.draftTitle = share.title || "Shared";
  state.draftMarkdown = [share.text, share.url].filter(Boolean).join("\n\n");
  render();
}

async function logout() {
  await api("/api/auth/logout", { method: "POST", body: "{}" });
  state.authenticated = false;
  state.view = "notes";
  render();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

void $;
void readCachedNotes;
void decryptAttachment;
void bytesToBase64;

boot().catch(async (err) => {
  const cached = await readCachedNotes().catch(() => []);
  root.innerHTML = `<main class="auth-shell"><section class="auth-card"><h1>D1 Notes</h1><p>${escapeHtml(err instanceof Error ? err.message : "Offline")}</p><p>${cached.length} cached notes available after unlock.</p></section></main>`;
});
