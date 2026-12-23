import "./styles.css";
import "highlight.js/styles/github-dark.css";
import MiniSearch from "minisearch";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api } from "./api";
import { cacheNotes, idbDraftStore, kvGet, kvSet, putCachedNote, readCachedNotes, type CachedNote } from "./idb";
import {
  createCollectionKeys,
  decryptAttachment,
  decryptAttachmentFilename,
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
import { attachmentMarkdown, parseAttachmentHref } from "../shared/attachments";
import {
  destroyNoteEditor,
  getNoteEditorMarkdown,
  mountNoteEditor,
  noteEditorIsFocused,
  setNoteEditorMarkdown,
} from "./note-editor";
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
import { buildPopoutUrl, parseAppSearch, POPOUT_WINDOW_FEATURES, popoutWindowName } from "../shared/app-url";
import {
  backupDraft,
  createDebouncedTask,
  flushPendingDrafts,
  isNetworkFailure,
  markDraftSynced,
  NOTES_CHANNEL_NAME,
  overlayPendingDrafts,
  parseNoteSavedMessage,
  saveIndicatorLabel,
  shouldApplyRemoteNote,
  type NoteDraft,
  type SaveIndicator,
} from "../shared/autosave";
import {
  captureNoteDraft,
  editorBindingMatches,
  noteFieldsEqual,
  noteListExcerpt,
  persistTargetId,
  shouldAcceptEditorChange,
  shouldPersistDraft,
  type NoteFields,
} from "../shared/note-session";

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
  draftTitle: string;
  draftMarkdown: string;
  draftTags: string;
  draftSlug: string;
  draftCollectionId: string;
  popout: boolean;
  saveState: SaveIndicator;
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
  draftTitle: "",
  draftMarkdown: "",
  draftTags: "",
  draftSlug: "",
  draftCollectionId: "",
  popout: false,
  saveState: "idle",
  status: "",
};

const WINDOW_ID = crypto.randomUUID();
const notesChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(NOTES_CHANNEL_NAME) : null;
let editorDirty = false;
let persistInFlight: Promise<void> | null = null;
let persistAgain = false;
let globalsBound = false;
let boundNoteId: string | null = null;
let hydratingEditor = false;
let pendingDraft: NoteDraft | null = null;
let editorBaseline: NoteFields | null = null;
const noteCipherKeys = new Map<string, string>();
const autosave = createDebouncedTask(() => persistPendingDraft(), 1000);

const root = document.querySelector<HTMLDivElement>("#app")!;

function $(html: string): string {
  return html;
}

function setStatus(message: string) {
  state.status = message;
  const el = document.querySelector(".status");
  if (el) el.textContent = message;
}

function setSaveState(next: SaveIndicator) {
  state.saveState = next;
  const el = document.querySelector(".save-state");
  if (el) {
    el.textContent = saveIndicatorLabel(next);
    el.setAttribute("data-state", next);
  }
}

function editorIsFocused(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  if (noteEditorIsFocused()) return true;
  return Boolean(active.closest(".editor") && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)));
}

async function boot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }
  const view = parseAppSearch(location.search);
  state.popout = view.popout;
  if (view.noteId) state.selectedNoteId = view.noteId;
  bindGlobalEditorEvents();
  try {
    const session = await api<{ authenticated: boolean; needsSetup: boolean; displayName: string | null; masterPublicKey: string | null }>(
      "/api/auth/session",
    );
    state.authenticated = session.authenticated;
    state.needsSetup = session.needsSetup;
    state.displayName = session.displayName;
    state.masterPublicKey = session.masterPublicKey;
  } catch (err) {
    if (await tryOfflineBoot()) return;
    throw err;
  }
  if (state.authenticated) {
    state.masterSecret = await loadMasterSecret();
    if (!state.masterSecret) {
      renderUnlock();
      return;
    }
    await loadWorkspace();
    await restoreSelectedNote();
    await restoreEditorFromRoute();
  }
  render();
  if (view.shared) {
    await consumeShare();
  }
}

async function tryOfflineBoot(): Promise<boolean> {
  state.masterSecret = await loadMasterSecret();
  if (!state.masterSecret) return false;
  const cachedCollections = (await kvGet<Collection[]>("collections-cache")) ?? [];
  const cachedNotes = await readCachedNotes();
  if (!cachedCollections.length && !cachedNotes.length) return false;
  state.authenticated = true;
  state.collections = cachedCollections;
  await unlockCollections();
  state.decrypted = new Map(cachedNotes.map((note) => [note.id, note]));
  await overlayLocalDrafts();
  await restoreSelectedNote();
  await restoreEditorFromRoute();
  setSaveState(navigator.onLine ? "idle" : "offline");
  render();
  return true;
}

async function loadWorkspace() {
  try {
    const [{ collections }, { notes }] = await Promise.all([
      api<{ collections: Collection[] }>("/api/collections"),
      api<{ notes: NoteRecord[] }>("/api/notes"),
    ]);
    state.collections = collections;
    state.notes = notes;
    await kvSet("collections-cache", collections);
    await unlockCollections();
    await decryptAllNotes();
    await overlayLocalDrafts();
    await syncPendingDrafts();
  } catch (err) {
    const cachedCollections = (await kvGet<Collection[]>("collections-cache")) ?? state.collections;
    const cachedNotes = await readCachedNotes();
    if (!cachedCollections.length && !cachedNotes.length && !state.decrypted.size) throw err;
    state.collections = cachedCollections;
    await unlockCollections();
    if (cachedNotes.length) state.decrypted = new Map(cachedNotes.map((note) => [note.id, note]));
    await overlayLocalDrafts();
    setSaveState("offline");
  }
}

async function overlayLocalDrafts() {
  const drafts = await idbDraftStore.list();
  const overlaid = overlayPendingDrafts([...state.decrypted.values()], drafts, (existing, draft) => ({
    id: draft.id,
    collectionId: draft.collectionId,
    title: draft.title,
    markdown: draft.markdown,
    tags: draft.tags,
    shortSlug: draft.shortSlug,
    isPublic: existing?.isPublic ?? false,
    updatedAt: draft.updatedAt,
  }));
  state.decrypted = new Map(overlaid.map((note) => [note.id, note]));
  await cacheNotes(overlaid);
}

async function restoreSelectedNote() {
  if (state.selectedNoteId) return;
  const lastNoteId = await kvGet<string>("last-note-id");
  if (lastNoteId && state.decrypted.has(lastNoteId)) state.selectedNoteId = lastNoteId;
}

async function rememberSelectedNote() {
  if (state.selectedNoteId && state.selectedNoteId !== "new") {
    await kvSet("last-note-id", state.selectedNoteId);
  }
}

async function restoreEditorFromRoute() {
  if (state.selectedNoteId && state.selectedNoteId !== "new") {
    const note = state.decrypted.get(state.selectedNoteId);
    if (note) {
      applyDraftFromNote(note);
      bindEditorToNote(note.id, fieldsFromNote(note));
    }
    await rememberSelectedNote();
    return;
  }
  const pendingNew = await idbDraftStore.get("new");
  if (pendingNew?.pending) {
    state.selectedNoteId = "new";
    applyDraftRecord(pendingNew);
    bindEditorToNote("new", currentEditorFields());
    pendingDraft = pendingNew;
    editorDirty = true;
    state.saveState = navigator.onLine ? "unsaved" : "offline";
  }
}

function applyDraftFromNote(note: CachedNote) {
  state.draftTitle = note.title;
  state.draftMarkdown = note.markdown;
  state.draftTags = note.tags.join(", ");
  state.draftSlug = note.shortSlug ?? "";
  state.draftCollectionId = note.collectionId;
}

function applyDraftRecord(draft: NoteDraft) {
  state.draftTitle = draft.title;
  state.draftMarkdown = draft.markdown;
  state.draftTags = draft.tags.join(", ");
  state.draftSlug = draft.shortSlug ?? "";
  state.draftCollectionId = draft.collectionId;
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

function noteCipherKey(note: NoteRecord): string {
  return `${note.iv}:${note.ciphertext}:${note.updatedAt}:${note.collectionId}`;
}

async function decryptAllNotes() {
  if (!state.masterSecret) return;
  const previous = state.decrypted;
  const decrypted: CachedNote[] = [];
  const next = new Map<string, CachedNote>();
  for (const note of state.notes) {
    const cipherKey = noteCipherKey(note);
    const cached = previous.get(note.id);
    if (cached && noteCipherKeys.get(note.id) === cipherKey) {
      const reused = { ...cached, shortSlug: note.shortSlug, isPublic: note.isPublic, updatedAt: note.updatedAt };
      decrypted.push(reused);
      next.set(note.id, reused);
      continue;
    }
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
      const fresh: CachedNote = {
        id: note.id,
        collectionId: note.collectionId,
        title: payload.title,
        markdown: payload.markdown,
        tags: payload.tags,
        shortSlug: note.shortSlug,
        isPublic: note.isPublic,
        updatedAt: note.updatedAt,
      };
      decrypted.push(fresh);
      next.set(note.id, fresh);
      noteCipherKeys.set(note.id, cipherKey);
    } catch {
      // Leave undecryptable notes out of the local cache.
    }
  }
  state.decrypted = next;
  for (const id of [...noteCipherKeys.keys()]) {
    if (!next.has(id)) noteCipherKeys.delete(id);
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
  if (
    !hydratingEditor &&
    editorBindingMatches(boundNoteId, state.selectedNoteId) &&
    (document.querySelector("#noteTitle") || document.querySelector("#noteTags") || document.querySelector("#noteSlug") || document.querySelector("#noteEditor"))
  ) {
    syncDraftFromDom();
  }
  if (state.needsSetup) {
    void destroyNoteEditor();
    return renderSetup();
  }
  if (!state.authenticated) {
    void destroyNoteEditor();
    return renderLogin();
  }
  if (!state.masterSecret) {
    void destroyNoteEditor();
    return renderUnlock();
  }
  if (state.view === "settings") {
    void destroyNoteEditor();
    return renderSettings();
  }
  if (state.view === "ios-share") {
    void destroyNoteEditor();
    return renderIosShare();
  }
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

function noteListHtml(): string {
  const notes = visibleNotes();
  return (
    notes
      .map(
        (note) => `
          <button class="note-row ${state.selectedNoteId === note.id ? "active" : ""}" data-note="${note.id}">
            <strong>${escapeHtml(note.title || "Untitled")}</strong>
            <span>${escapeHtml(noteListExcerpt(note.markdown))}</span>
          </button>`,
      )
      .join("") || `<p class="empty">No notes yet.</p>`
  );
}

function bindNoteList() {
  document.querySelectorAll("[data-note]").forEach((button) => {
    button.addEventListener("click", () => void selectNote((button as HTMLElement).dataset.note!));
  });
}

function refreshNoteList() {
  const list = document.querySelector(".list");
  if (!list) return;
  list.innerHTML = noteListHtml();
  bindNoteList();
}

function currentCollectionId(): string {
  return (
    (document.querySelector("#noteCollection") as HTMLSelectElement | null)?.value ||
    state.draftCollectionId ||
    (state.selectedCollectionId === "all" ? state.collections[0]?.id : state.selectedCollectionId) ||
    ""
  );
}

function parsedDraftTags(): string[] {
  return state.draftTags
    .split(",")
    .map((tag) => tag.trim().replace(/^#/, ""))
    .filter(Boolean);
}

function currentEditorFields(overrides: Partial<NoteFields> = {}): NoteFields {
  return {
    collectionId: overrides.collectionId ?? currentCollectionId(),
    title: (overrides.title ?? state.draftTitle).trim() || "Untitled",
    markdown: overrides.markdown ?? state.draftMarkdown,
    tags: overrides.tags ?? parsedDraftTags(),
    shortSlug: overrides.shortSlug ?? (state.draftSlug || null),
  };
}

function fieldsFromNote(note: CachedNote): NoteFields {
  return {
    collectionId: note.collectionId,
    title: note.title.trim() || "Untitled",
    markdown: note.markdown,
    tags: [...note.tags],
    shortSlug: note.shortSlug,
  };
}

function bindEditorToNote(noteId: string, baseline: NoteFields) {
  boundNoteId = noteId;
  editorBaseline = { ...baseline, tags: [...baseline.tags] };
  editorDirty = false;
  pendingDraft = null;
}

function renderApp() {
  const selected = currentNote();
  const selectedCollectionId = state.draftCollectionId || selected?.collectionId || "";
  const collectionOptions = state.collections
    .map((collection) => `<option value="${collection.id}" ${selectedCollectionId === collection.id ? "selected" : ""}>${escapeHtml(collection.name)}</option>`)
    .join("");
  const editorOpen = Boolean(selected || state.selectedNoteId === "new");
  const editorHtml = `
      <section class="editor">
        ${
          editorOpen
            ? `
          <div class="editor-toolbar">
            <select id="noteCollection">${collectionOptions}</select>
            <input id="noteSlug" placeholder="short-url" value="${escapeAttr(state.draftSlug)}" />
            ${state.popout ? "" : `<button id="popoutBtn" class="ghost">Pop out</button>`}
            <button id="publishBtn" class="ghost">${selected?.isPublic ? "Unpublish" : "Publish"}</button>
            <button id="deleteBtn" class="ghost">Delete</button>
            <span class="save-state" data-state="${state.saveState}" role="status">${escapeHtml(saveIndicatorLabel(state.saveState))}</span>
          </div>
          <input id="noteTitle" class="title" placeholder="Title" value="${escapeAttr(state.draftTitle)}" />
          <input id="noteTags" placeholder="tags, comma separated" value="${escapeAttr(state.draftTags)}" />
          <div id="noteEditor" class="note-editor" data-drop-target="true"></div>
          <label class="attach">Attach file <input id="fileInput" type="file" /></label>
        `
            : `<div class="empty-editor"><h2>Select a note</h2><p>Private notes stay encrypted in D1. Search runs locally after decrypt.</p></div>`
        }
        <p class="status">${state.status}</p>
      </section>`;

  root.innerHTML = state.popout
    ? `<div class="shell popout">${editorHtml}</div>`
    : `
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
        ${noteListHtml()}
      </section>
      ${editorHtml}
    </div>`;

  document.querySelector("#search")?.addEventListener("input", (event) => {
    state.query = (event.target as HTMLInputElement).value;
    refreshNoteList();
  });
  document.querySelectorAll("[data-collection]").forEach((button) => {
    button.addEventListener("click", () => {
      void flushPendingEdits().then(() => {
        state.selectedCollectionId = (button as HTMLElement).dataset.collection as string;
        document.querySelectorAll("[data-collection]").forEach((item) => {
          item.classList.toggle("active", (item as HTMLElement).dataset.collection === state.selectedCollectionId);
        });
        refreshNoteList();
      });
    });
  });
  document.querySelectorAll("[data-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      const tag = (button as HTMLElement).dataset.tag!;
      state.selectedTag = state.selectedTag === tag ? null : tag;
      document.querySelectorAll("[data-tag]").forEach((item) => {
        item.classList.toggle("active", (item as HTMLElement).dataset.tag === state.selectedTag);
      });
      refreshNoteList();
    });
  });
  bindNoteList();
  document.querySelector("#newNoteBtn")?.addEventListener("click", () => void startNewNote());
  document.querySelector("#settingsBtn")?.addEventListener("click", () => {
    void flushPendingEdits().then(() => {
      state.view = "settings";
      render();
    });
  });
  document.querySelector("#popoutBtn")?.addEventListener("click", () => void popOutNote());
  document.querySelector("#publishBtn")?.addEventListener("click", () => void togglePublish());
  document.querySelector("#deleteBtn")?.addEventListener("click", () => void deleteNote());
  document.querySelector("#fileInput")?.addEventListener("change", (event) => void attachFile(event));
  bindEditorInputs();
  bindEditorDropTarget();
  if (state.selectedNoteId && boundNoteId !== state.selectedNoteId) {
    bindEditorToNote(state.selectedNoteId, currentEditorFields());
  }
  void mountCurrentNoteEditor();
  if (state.popout) document.title = `${state.draftTitle || "Untitled"} · D1 Notes`;
}

function bindEditorInputs() {
  const onEdit = () => {
    syncDraftFromDom();
    markEditorDirty();
  };
  for (const selector of ["#noteTitle", "#noteTags", "#noteSlug"]) {
    document.querySelector(selector)?.addEventListener("input", onEdit);
  }
  document.querySelector("#noteCollection")?.addEventListener("change", onEdit);
}

function bindEditorDropTarget() {
  const editor = document.querySelector(".editor");
  if (!editor) return;
  editor.addEventListener("dragover", (event) => {
    if ([...(event as DragEvent).dataTransfer?.types ?? []].includes("Files")) {
      event.preventDefault();
    }
  });
  editor.addEventListener("drop", (event) => {
    const files = [...((event as DragEvent).dataTransfer?.files ?? [])];
    if (!files.length) return;
    if ((event.target as HTMLElement | null)?.closest("#noteEditor")) return;
    event.preventDefault();
    void attachFiles(files);
  });
}

async function mountCurrentNoteEditor() {
  const host = document.querySelector<HTMLElement>("#noteEditor");
  if (!host) {
    await destroyNoteEditor();
    return;
  }
  hydratingEditor = true;
  const mountedFor = boundNoteId;
  await mountNoteEditor(host, state.draftMarkdown, {
    onChange: (markdown) => {
      if (hydratingEditor) return;
      if (!mountedFor || mountedFor !== boundNoteId || mountedFor !== state.selectedNoteId) return;
      if (!editorBindingMatches(boundNoteId, state.selectedNoteId)) return;
      const next = currentEditorFields({ markdown });
      if (!shouldAcceptEditorChange({
        hydrating: hydratingEditor,
        boundNoteId,
        selectedNoteId: state.selectedNoteId,
        next,
        baseline: editorBaseline,
      })) {
        return;
      }
      state.draftMarkdown = markdown;
      markEditorDirty();
    },
    onUploadFile: (file) => uploadEditorFile(file),
    resolveImageUrl: (url) => resolveEditorImageUrl(url),
    onOpenAttachment: (id) => openAttachment(id),
    onOpenHref: (href) => openExternalHref(href),
    onOpenImageSrc: (src) => {
      for (const [id, objectUrl] of attachmentObjectUrls) {
        if (objectUrl === src) {
          void openAttachment(id);
          return true;
        }
      }
      return false;
    },
  });
  const hydrated = getNoteEditorMarkdown();
  if (hydrated !== null) state.draftMarkdown = hydrated;
  if (boundNoteId) editorBaseline = currentEditorFields();
  hydratingEditor = false;
}

function markEditorDirty() {
  if (!editorBindingMatches(boundNoteId, state.selectedNoteId) || hydratingEditor) return;
  const fields = currentEditorFields();
  if (editorBaseline && noteFieldsEqual(fields, editorBaseline)) return;
  const captured = captureNoteDraft(boundNoteId!, fields);
  pendingDraft = {
    id: captured.id,
    collectionId: captured.collectionId,
    title: captured.title,
    markdown: captured.markdown,
    tags: captured.tags,
    shortSlug: captured.shortSlug,
    updatedAt: captured.updatedAt,
    pending: true,
    isNew: captured.id === "new",
  };
  editorDirty = true;
  setSaveState("unsaved");
  void backupCapturedDraft(pendingDraft);
  autosave.schedule();
}

async function backupCapturedDraft(draft: NoteDraft): Promise<NoteDraft> {
  const stored = await backupDraft(idbDraftStore, draft);
  applyDraftLocally(stored);
  return stored;
}

async function backupCurrentDraft(): Promise<NoteDraft | null> {
  if (pendingDraft) return backupCapturedDraft(pendingDraft);
  if (!editorBindingMatches(boundNoteId, state.selectedNoteId)) return pendingDraft;
  syncDraftFromDom();
  if (!editorDirty) return null;
  markEditorDirty();
  return pendingDraft ? backupCapturedDraft(pendingDraft) : null;
}

function applyDraftLocally(draft: NoteDraft) {
  if (draft.id === "new") return;
  const existing = state.decrypted.get(draft.id);
  const cached: CachedNote = {
    id: draft.id,
    collectionId: draft.collectionId,
    title: draft.title,
    markdown: draft.markdown,
    tags: draft.tags,
    shortSlug: draft.shortSlug,
    isPublic: existing?.isPublic ?? false,
    updatedAt: draft.updatedAt,
  };
  state.decrypted.set(draft.id, cached);
  void putCachedNote(cached);
  refreshNoteList();
}

function highlightSelectedNote() {
  document.querySelectorAll("[data-note]").forEach((button) => {
    button.classList.toggle("active", (button as HTMLElement).dataset.note === state.selectedNoteId);
  });
}

function paintEditorFields() {
  const title = document.querySelector("#noteTitle") as HTMLInputElement | null;
  const tags = document.querySelector("#noteTags") as HTMLInputElement | null;
  const slug = document.querySelector("#noteSlug") as HTMLInputElement | null;
  const collection = document.querySelector("#noteCollection") as HTMLSelectElement | null;
  if (title) title.value = state.draftTitle;
  if (tags) tags.value = state.draftTags;
  if (slug) slug.value = state.draftSlug;
  if (collection && state.draftCollectionId) collection.value = state.draftCollectionId;
}

async function selectNote(id: string) {
  if (state.selectedNoteId === id) return;
  await flushPendingEdits();
  const note = state.decrypted.get(id);
  if (!note) return;
  hydratingEditor = true;
  state.selectedNoteId = id;
  applyDraftFromNote(note);
  bindEditorToNote(id, fieldsFromNote(note));
  state.saveState = "idle";
  if (document.querySelector("#noteTitle") && document.querySelector("#noteEditor")) {
    highlightSelectedNote();
    paintEditorFields();
    await mountCurrentNoteEditor();
  } else {
    render();
  }
  void rememberSelectedNote();
}

async function startNewNote() {
  await flushPendingEdits();
  hydratingEditor = true;
  state.selectedNoteId = "new";
  state.draftTitle = "";
  state.draftMarkdown = "";
  state.draftTags = "";
  state.draftSlug = "";
  state.saveState = "idle";
  if (state.selectedCollectionId === "all" && state.collections[0]) {
    state.selectedCollectionId = state.collections[0].id;
  }
  state.draftCollectionId =
    state.selectedCollectionId === "all" ? state.collections[0]?.id ?? "" : state.selectedCollectionId;
  bindEditorToNote("new", currentEditorFields());
  render();
}

function syncDraftFromDom() {
  if (!editorBindingMatches(boundNoteId, state.selectedNoteId)) return;
  const title = document.querySelector("#noteTitle") as HTMLInputElement | null;
  const markdown = getNoteEditorMarkdown();
  const tags = document.querySelector("#noteTags") as HTMLInputElement | null;
  const slug = document.querySelector("#noteSlug") as HTMLInputElement | null;
  const collection = document.querySelector("#noteCollection") as HTMLSelectElement | null;
  if (title) state.draftTitle = title.value;
  if (markdown !== null) state.draftMarkdown = markdown;
  if (tags) state.draftTags = tags.value;
  if (slug) state.draftSlug = slug.value;
  if (collection) state.draftCollectionId = collection.value;
}

function captureDirtyEditorIfNeeded() {
  if (!editorBindingMatches(boundNoteId, state.selectedNoteId) || hydratingEditor) return;
  syncDraftFromDom();
  const fields = currentEditorFields();
  if (editorBaseline && noteFieldsEqual(fields, editorBaseline) && !editorDirty) return;
  if (editorBaseline && noteFieldsEqual(fields, editorBaseline)) {
    editorDirty = false;
    pendingDraft = null;
    return;
  }
  markEditorDirty();
}

async function flushPendingEdits() {
  captureDirtyEditorIfNeeded();
  autosave.cancel();
  if (pendingDraft) await persistPendingDraft();
}

async function saveNote() {
  autosave.cancel();
  await persistPendingDraft();
}

async function persistPendingDraft() {
  persistAgain = true;
  if (persistInFlight) {
    await persistInFlight;
    return;
  }
  persistInFlight = (async () => {
    while (persistAgain) {
      persistAgain = false;
      await persistCapturedDraft();
    }
  })().finally(() => {
    persistInFlight = null;
  });
  await persistInFlight;
}

async function persistCurrentNote() {
  captureDirtyEditorIfNeeded();
  if (!pendingDraft && editorDirty) markEditorDirty();
  if (!pendingDraft && boundNoteId === "new" && editorBindingMatches(boundNoteId, state.selectedNoteId)) {
    const fields = currentEditorFields();
    pendingDraft = {
      id: "new",
      collectionId: fields.collectionId,
      title: fields.title,
      markdown: fields.markdown,
      tags: fields.tags,
      shortSlug: fields.shortSlug,
      updatedAt: Date.now(),
      pending: true,
      isNew: true,
    };
  }
  await persistPendingDraft();
}

async function persistCapturedDraft() {
  const draft = pendingDraft;
  if (!draft) return;
  const targetId = persistTargetId(draft);
  const baseline = editorBaseline && boundNoteId === targetId ? editorBaseline : fieldsFromCached(targetId);
  if (!shouldPersistDraft(draft, baseline, true) && targetId !== "new") {
    pendingDraft = null;
    if (boundNoteId === targetId) editorDirty = false;
    return;
  }
  await backupCapturedDraft(draft);
  const dek = state.collectionDeks.get(draft.collectionId);
  if (!dek) return setStatus("Collection key unavailable.");
  if (boundNoteId === targetId) setSaveState("saving");
  const payload: NotePayload = {
    title: draft.title,
    markdown: draft.markdown,
    tags: draft.tags,
  };
  try {
    if (!navigator.onLine) throw new TypeError("Failed to fetch");
    const encrypted = await encryptNoteWithDek(dek, payload);
    let noteId = targetId;
    let updatedAt = Date.now();
    if (targetId === "new") {
      const { note } = await api<{ note: NoteRecord }>("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          collectionId: draft.collectionId,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          envelope: encrypted.envelope,
          shortSlug: draft.shortSlug,
        }),
      });
      await markDraftSynced(idbDraftStore, "new", note.id);
      noteId = note.id;
      updatedAt = note.updatedAt;
      if (state.selectedNoteId === "new") state.selectedNoteId = note.id;
      if (boundNoteId === "new") boundNoteId = note.id;
      state.notes = [note, ...state.notes.filter((item) => item.id !== note.id)];
      noteCipherKeys.set(note.id, noteCipherKey(note));
    } else {
      const { note } = await api<{ note: NoteRecord }>(`/api/notes/${targetId}`, {
        method: "PATCH",
        body: JSON.stringify({
          collectionId: draft.collectionId,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          envelope: encrypted.envelope,
          shortSlug: draft.shortSlug,
        }),
      });
      await markDraftSynced(idbDraftStore, targetId);
      updatedAt = note.updatedAt;
      state.notes = state.notes.map((item) => (item.id === note.id ? note : item));
      noteCipherKeys.set(note.id, noteCipherKey(note));
    }
    const cached: CachedNote = {
      id: noteId,
      collectionId: draft.collectionId,
      title: draft.title,
      markdown: draft.markdown,
      tags: draft.tags,
      shortSlug: draft.shortSlug,
      isPublic: state.decrypted.get(noteId)?.isPublic ?? false,
      updatedAt,
    };
    state.decrypted.set(cached.id, cached);
    await putCachedNote(cached);
    if (pendingDraft?.id === targetId || pendingDraft?.id === "new") pendingDraft = null;
    if (boundNoteId === noteId || boundNoteId === targetId) {
      editorDirty = false;
      editorBaseline = {
        collectionId: draft.collectionId,
        title: draft.title,
        markdown: draft.markdown,
        tags: [...draft.tags],
        shortSlug: draft.shortSlug,
      };
      setSaveState("saved");
    }
    setStatus("");
    refreshNoteList();
    if (state.selectedNoteId === noteId) void rememberSelectedNote();
    notesChannel?.postMessage({ type: "note-saved", noteId: cached.id, updatedAt, source: WINDOW_ID });
    if (state.popout && state.selectedNoteId === noteId) document.title = `${cached.title || "Untitled"} · D1 Notes`;
  } catch (err) {
    if (isNetworkFailure(err, navigator.onLine)) {
      if (boundNoteId === targetId) {
        editorDirty = false;
        setSaveState("offline");
      }
      return;
    }
    if (boundNoteId === targetId) {
      editorDirty = true;
      setSaveState("unsaved");
    }
    setStatus(err instanceof Error ? err.message : "Save failed");
  }
}

function fieldsFromCached(noteId: string): NoteFields | null {
  const note = state.decrypted.get(noteId);
  return note ? fieldsFromNote(note) : null;
}

async function syncPendingDrafts() {
  if (!navigator.onLine) return;
  const result = await flushPendingDrafts(idbDraftStore, async (draft) => {
    const dek = state.collectionDeks.get(draft.collectionId);
    if (!dek) throw new Error("Collection key unavailable.");
    const encrypted = await encryptNoteWithDek(dek, {
      title: draft.title,
      markdown: draft.markdown,
      tags: draft.tags,
    });
    if (draft.isNew || draft.id === "new") {
      const { note } = await api<{ note: NoteRecord }>("/api/notes", {
        method: "POST",
        body: JSON.stringify({
          collectionId: draft.collectionId,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          envelope: encrypted.envelope,
          shortSlug: draft.shortSlug,
        }),
      });
      if (state.selectedNoteId === "new") state.selectedNoteId = note.id;
      return { id: note.id };
    }
    const { note } = await api<{ note: NoteRecord }>(`/api/notes/${draft.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        collectionId: draft.collectionId,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        envelope: encrypted.envelope,
        shortSlug: draft.shortSlug,
      }),
    });
    return { id: note.id };
  });
  if (result.synced.length) {
    const [{ collections }, { notes }] = await Promise.all([
      api<{ collections: Collection[] }>("/api/collections"),
      api<{ notes: NoteRecord[] }>("/api/notes"),
    ]);
    state.collections = collections;
    state.notes = notes;
    await kvSet("collections-cache", collections);
    await unlockCollections();
    await decryptAllNotes();
    await overlayLocalDrafts();
    if (state.selectedNoteId && state.selectedNoteId !== "new" && !editorDirty) {
      const note = state.decrypted.get(state.selectedNoteId);
      if (note) applyDraftFromNote(note);
    }
    setSaveState("saved");
  }
}

async function popOutNote() {
  await flushPendingEdits();
  if (state.selectedNoteId === "new") await persistCurrentNote();
  const noteId = state.selectedNoteId;
  if (!noteId || noteId === "new") return setStatus("Could not pop out this note yet.");
  window.open(buildPopoutUrl(noteId), popoutWindowName(noteId), POPOUT_WINDOW_FEATURES);
}

async function togglePublish() {
  await flushPendingEdits();
  if (!state.selectedNoteId || state.selectedNoteId === "new") await persistCurrentNote();
  if (!state.selectedNoteId || state.selectedNoteId === "new") return setStatus("Could not publish this note yet.");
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
    const refreshed = state.decrypted.get(note.id);
    if (refreshed) applyDraftFromNote(refreshed);
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Publish failed");
  }
}

async function deleteNote() {
  if (!state.selectedNoteId || state.selectedNoteId === "new") return;
  if (!confirm("Delete this note?")) return;
  autosave.cancel();
  editorDirty = false;
  pendingDraft = null;
  boundNoteId = null;
  const noteId = state.selectedNoteId;
  await api(`/api/notes/${noteId}`, { method: "DELETE" });
  await idbDraftStore.delete(noteId);
  await kvSet("last-note-id", null);
  state.selectedNoteId = null;
  await loadWorkspace();
  render();
}

function bindGlobalEditorEvents() {
  if (globalsBound) return;
  globalsBound = true;
  window.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveNote();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushPendingEdits();
  });
  window.addEventListener("beforeunload", () => {
    if (pendingDraft) void backupCapturedDraft(pendingDraft);
    void flushPendingEdits();
  });
  window.addEventListener("offline", () => {
    if (editorDirty || state.saveState === "unsaved" || state.saveState === "saving") setSaveState("offline");
  });
  window.addEventListener("online", () => {
    void (async () => {
      await flushPendingEdits();
      await syncPendingDrafts();
      if (!editorDirty) refreshNoteList();
    })();
  });
  window.addEventListener("focus", () => {
    void refreshFromOtherWindows();
  });
  notesChannel?.addEventListener("message", (event) => {
    const message = parseNoteSavedMessage(event.data);
    if (!message || message.source === WINDOW_ID) return;
    void applyRemoteNoteUpdate(message.noteId);
  });
}

async function refreshFromOtherWindows() {
  if (!state.authenticated || !state.masterSecret || state.view !== "notes") return;
  if (editorDirty || persistInFlight) return;
  try {
    await loadWorkspace();
    if (state.selectedNoteId && state.selectedNoteId !== "new") {
      const note = state.decrypted.get(state.selectedNoteId);
      if (note && shouldApplyRemoteNote({
        remoteNoteId: note.id,
        selectedNoteId: state.selectedNoteId,
        editorDirty,
        editorFocused: editorIsFocused(),
      })) {
        applyDraftFromNote(note);
        bindEditorToNote(note.id, fieldsFromNote(note));
        hydratingEditor = true;
        applyDraftFieldsToDom(note);
        hydratingEditor = false;
      }
    }
    refreshNoteList();
  } catch {
    // Keep the current editor contents if a background refresh fails.
  }
}

async function applyRemoteNoteUpdate(noteId: string) {
  const applyToEditor = shouldApplyRemoteNote({
    remoteNoteId: noteId,
    selectedNoteId: state.selectedNoteId,
    editorDirty,
    editorFocused: editorIsFocused(),
  });
  try {
    await loadWorkspace();
  } catch {
    return;
  }
  refreshNoteList();
  if (!applyToEditor) return;
  const note = state.decrypted.get(noteId);
  if (!note) return;
  applyDraftFromNote(note);
  bindEditorToNote(note.id, fieldsFromNote(note));
  hydratingEditor = true;
  applyDraftFieldsToDom(note);
  hydratingEditor = false;
  setSaveState("saved");
}

function applyDraftFieldsToDom(note: CachedNote) {
  const title = document.querySelector("#noteTitle") as HTMLInputElement | null;
  const tags = document.querySelector("#noteTags") as HTMLInputElement | null;
  const slug = document.querySelector("#noteSlug") as HTMLInputElement | null;
  const collection = document.querySelector("#noteCollection") as HTMLSelectElement | null;
  if (title) title.value = note.title;
  setNoteEditorMarkdown(note.markdown);
  if (tags) tags.value = note.tags.join(", ");
  if (slug) slug.value = note.shortSlug ?? "";
  if (collection) collection.value = note.collectionId;
}

async function attachFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  await attachFiles(files);
}

async function attachFiles(files: File[]) {
  if (!files.length) return;
  try {
    for (const file of files) {
      const uploaded = await uploadEditorFile(file);
      syncDraftFromDom();
      const next = `${state.draftMarkdown.replace(/\s+$/, "")}\n\n${uploaded.markdown}\n`;
      state.draftMarkdown = next;
      setNoteEditorMarkdown(next);
      markEditorDirty();
    }
    await saveNote();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not attach file");
  }
}

async function ensurePersistedNote(): Promise<{ id: string; collectionId: string }> {
  await flushPendingEdits();
  if (!state.selectedNoteId) throw new Error("Select a note first.");
  if (state.selectedNoteId === "new") await persistCurrentNote();
  const noteId = state.selectedNoteId;
  if (!noteId || noteId === "new") throw new Error("Could not save the note before attaching files.");
  const collectionId = currentCollectionId() || currentNote()?.collectionId || "";
  if (!collectionId) throw new Error("Collection unavailable.");
  return { id: noteId, collectionId };
}

async function uploadEditorFile(file: File): Promise<{ id: string; markdown: string }> {
  const note = await ensurePersistedNote();
  const dek = state.collectionDeks.get(note.collectionId);
  if (!dek) throw new Error("Collection key unavailable.");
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
  return { id, markdown: attachmentMarkdown(file.name, id, file.type || "application/octet-stream") };
}

interface AttachmentPayload {
  id: string;
  collectionId: string;
  noteId: string | null;
  filenameCiphertext: string;
  filenameIv: string;
  contentType: string;
  size: number;
  iv: string;
  envelope: NoteRecord["envelope"];
  ciphertextBase64: string;
}

const attachmentObjectUrls = new Map<string, string>();

async function fetchDecryptedAttachment(id: string): Promise<{ blob: Blob; filename: string; contentType: string }> {
  if (!state.masterSecret) throw new Error("Vault is locked.");
  const payload = await api<AttachmentPayload>(`/api/attachments/${id}`);
  const dek = state.collectionDeks.get(payload.collectionId);
  const secret = state.collectionSecrets.get(payload.collectionId);
  if (!dek || !secret) throw new Error("Collection key unavailable.");
  const bytes = await decryptAttachment(
    payload.envelope,
    dek,
    secret,
    state.masterSecret,
    payload.iv,
    payload.ciphertextBase64,
  );
  let filename = "attachment";
  try {
    filename = await decryptAttachmentFilename(
      payload.envelope,
      dek,
      secret,
      state.masterSecret,
      payload.filenameIv,
      payload.filenameCiphertext,
    );
  } catch {
    // Keep a generic filename if the stored name cannot be decrypted.
  }
  return {
    blob: new Blob([toArrayBuffer(bytes)], { type: payload.contentType || "application/octet-stream" }),
    filename,
    contentType: payload.contentType || "application/octet-stream",
  };
}

async function resolveEditorImageUrl(url: string): Promise<string> {
  const attachment = parseAttachmentHref(url);
  if (!attachment) return url;
  const cached = attachmentObjectUrls.get(attachment.id);
  if (cached) return cached;
  try {
    const decrypted = await fetchDecryptedAttachment(attachment.id);
    const objectUrl = URL.createObjectURL(decrypted.blob);
    attachmentObjectUrls.set(attachment.id, objectUrl);
    return objectUrl;
  } catch {
    return url;
  }
}

async function openAttachment(id: string) {
  try {
    const decrypted = await fetchDecryptedAttachment(id);
    const objectUrl = URL.createObjectURL(decrypted.blob);
    const opened = window.open(objectUrl, "_blank", "noopener,noreferrer");
    if (!opened) {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = decrypted.filename;
      link.rel = "noopener";
      link.click();
    }
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not open attachment");
  }
}

function openExternalHref(href: string) {
  window.open(href, "_blank", "noopener,noreferrer");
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
  await startNewNote();
  state.draftTitle = share.title || "Shared";
  state.draftMarkdown = [share.text, share.url].filter(Boolean).join("\n\n");
  markEditorDirty();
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
void bytesToBase64;

boot().catch(async (err) => {
  const cached = await readCachedNotes().catch(() => []);
  root.innerHTML = `<main class="auth-shell"><section class="auth-card"><h1>D1 Notes</h1><p>${escapeHtml(err instanceof Error ? err.message : "Offline")}</p><p>${cached.length} cached notes available after unlock.</p></section></main>`;
});
