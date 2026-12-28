import "./styles.css";
import "highlight.js/styles/github-dark.css";
import MiniSearch from "minisearch";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { renderSVG } from "uqr";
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
  unwrapMasterSecretFromEnrollment,
  wrapMasterSecretForEnrollment,
  unwrapCollectionDek,
  unwrapCollectionSecret,
} from "./keys";
import { excerptFromMarkdown, renderMarkdown } from "./markdown";
import { fallbackCopyWithTextarea } from "./clipboard";
import { attachmentMarkdown, parseAttachmentHref } from "../../src/shared/attachments";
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
} from "../../src/shared/crypto";
import { DEFAULT_COLLECTIONS, type NoteEnvelope, type NotePayload } from "../../src/shared/types";
import { DEFAULT_APP_NAME } from "../../src/shared/config";
import { defaultInstanceSettings, type InstanceSettings, type ThemePreference } from "../../src/shared/instance";
import { buildEnrollUrl, parseEnrollLocation } from "../../src/shared/enroll";
import { applyThemePreference, readThemePreference, THEME_STORAGE_KEY, writeThemePreference } from "./theme";
import {
  DATE_FORMAT_STORAGE_KEY,
  editorTimestampsHtml,
  editorTimestampsModel,
  formatCompactRelativeTime,
  formatDisplayDate,
  formatDisplayDateTime,
  formatIso8601,
  noteAgePillHtml,
  readDateFormatPreference,
  writeDateFormatPreference,
  type DateFormatPreference,
} from "../../src/shared/dates";
import { bytesToBase64, bytesToBase64Url, randomBytes, toArrayBuffer } from "../../src/shared/bytes";
import {
  buildPopoutUrl,
  buildPrintPreviewUrl,
  parseAppSearch,
  POPOUT_WINDOW_FEATURES,
  popoutWindowName,
  printPreviewWindowName,
} from "../../src/shared/app-url";
import {
  copyTextToClipboard,
  createExportMenuState,
  EXPORT_COPIED_LABEL,
  EXPORT_COPY_FAILED_LABEL,
  noteMarkdownForExport,
  notePreviewContent,
  reduceExportMenu,
  type ExportMenuEvent,
} from "../../src/shared/note-export";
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
} from "../../src/shared/autosave";
import {
  captureNoteDraft,
  editorBindingMatches,
  noteFieldsEqual,
  noteListExcerpt,
  persistTargetId,
  shouldAcceptEditorChange,
  shouldPersistDraft,
  type NoteFields,
} from "../../src/shared/note-session";
import { NOTES_PAGE_SIZE, pageForItemIndex, paginateList } from "../../src/shared/pagination";
import {
  beginSwipeGesture,
  canSwipeBackFromPane,
  finishSwipeGesture,
  isMobileLayoutWidth,
  MOBILE_LAYOUT_MAX_WIDTH,
  moveSwipeGesture,
  reduceMobileNav,
  type MobileNavEvent,
  type MobilePane,
  type SwipeGesture,
} from "../../src/shared/mobile-nav";
import {
  addTagToList,
  consumeTagDelimiters,
  formatCommittedTags,
  nextSelectedTag,
  parseCommittedTags,
  removeTagFromList,
  tagsEqual,
} from "../../src/shared/tags";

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

function noteCreatedAt(note: { createdAt?: number; updatedAt: number }): number {
  return note.createdAt ?? note.updatedAt;
}

interface AppState {
  authenticated: boolean;
  needsSetup: boolean;
  displayName: string | null;
  appName: string;
  settings: InstanceSettings;
  setupStep: number;
  enroll: { token: string; wrapKey: string | null } | null;
  pendingDevicePrompt: boolean;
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
  draftTagInput: string;
  draftSlug: string;
  draftCollectionId: string;
  popout: boolean;
  preview: boolean;
  print: boolean;
  saveState: SaveIndicator;
  status: string;
  listPage: number;
  collectionsOpen: boolean;
  tagsOpen: boolean;
  mobilePane: MobilePane;
}

const state: AppState = {
  authenticated: false,
  needsSetup: false,
  displayName: null,
  appName: DEFAULT_APP_NAME,
  settings: defaultInstanceSettings(),
  setupStep: 1,
  enroll: null,
  pendingDevicePrompt: false,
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
  draftTagInput: "",
  draftSlug: "",
  draftCollectionId: "",
  popout: false,
  preview: false,
  print: false,
  saveState: "idle",
  status: "",
  listPage: 1,
  collectionsOpen: true,
  tagsOpen: true,
  mobilePane: "collections",
};

const WINDOW_ID = crypto.randomUUID();
const notesChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(NOTES_CHANNEL_NAME) : null;
let editorDirty = false;
let persistInFlight: Promise<void> | null = null;
let persistAgain = false;
let globalsBound = false;
let boundNoteId: string | null = null;
let editorMountGeneration = 0;
let hydratingEditor = false;
let pendingDraft: NoteDraft | null = null;
let editorBaseline: NoteFields | null = null;
const noteCipherKeys = new Map<string, string>();
const autosave = createDebouncedTask(() => persistPendingDraft(), 1000);
let dateFormat: DateFormatPreference = readDateFormatPreference(typeof localStorage === "undefined" ? null : localStorage);
let themePreference: ThemePreference = readThemePreference(typeof localStorage === "undefined" ? null : localStorage);
applyThemePreference(themePreference);

function appTitle(): string {
  return state.appName || DEFAULT_APP_NAME;
}
let timestampTicker: number | null = null;
let exportMenu = createExportMenuState();
let exportStatusTimer: number | null = null;
let printPreviewStarted = false;
let mobileLayoutActive = false;
let swipeGesture: SwipeGesture | null = null;
let swipeBackBound = false;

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
  state.preview = view.preview;
  state.print = view.print;
  if (view.noteId) state.selectedNoteId = view.noteId;
  bindGlobalEditorEvents();
  bindSwipeBack();
  bindMobileLayoutResize();
  startTimestampTicker();
  state.enroll = parseEnrollLocation(location);
  try {
    const session = await api<{
      authenticated: boolean;
      needsSetup: boolean;
      displayName: string | null;
      masterPublicKey: string | null;
      appName?: string;
      settings?: InstanceSettings;
    }>("/api/auth/session");
    state.authenticated = session.authenticated;
    state.needsSetup = session.needsSetup;
    state.displayName = session.displayName;
    state.masterPublicKey = session.masterPublicKey;
    if (session.settings) applyInstanceSettings(session.settings);
    else if (session.appName) state.appName = session.appName;
  } catch (err) {
    if (await tryOfflineBoot()) return;
    throw err;
  }
  document.title = appTitle();
  if (state.enroll) {
    render();
    return;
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
    revealSelectedNoteInList();
    syncMobilePaneAfterBoot(Boolean(view.noteId));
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
  revealSelectedNoteInList();
  syncMobilePaneAfterBoot(Boolean(parseAppSearch(location.search).noteId));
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
    createdAt: existing ? noteCreatedAt(existing) : draft.updatedAt,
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
  state.draftTags = formatCommittedTags(note.tags);
  state.draftTagInput = "";
  state.draftSlug = note.shortSlug ?? "";
  state.draftCollectionId = note.collectionId;
}

function applyDraftRecord(draft: NoteDraft) {
  state.draftTitle = draft.title;
  state.draftMarkdown = draft.markdown;
  state.draftTags = formatCommittedTags(draft.tags);
  state.draftTagInput = "";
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
      const reused = {
        ...cached,
        shortSlug: note.shortSlug,
        isPublic: note.isPublic,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      };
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
        createdAt: note.createdAt,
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

function selectedNoteTimestamps(): { createdAt: number; updatedAt: number } | null {
  if (!state.selectedNoteId || state.selectedNoteId === "new") return null;
  const record = state.notes.find((note) => note.id === state.selectedNoteId);
  if (record) return { createdAt: record.createdAt, updatedAt: record.updatedAt };
  const cached = state.decrypted.get(state.selectedNoteId);
  if (!cached) return null;
  return { createdAt: noteCreatedAt(cached), updatedAt: cached.updatedAt };
}

function editorTimestampsMarkup(selected: CachedNote | undefined): string {
  const timestamps = selectedNoteTimestamps();
  if (!selected || !timestamps) return "";
  return editorTimestampsHtml(timestamps.createdAt, timestamps.updatedAt);
}

function refreshEditorTimestamps() {
  const timestamps = selectedNoteTimestamps();
  let host = document.querySelector(".note-timestamps");
  if (!timestamps) {
    host?.remove();
    return;
  }
  const actions = document.querySelector(".editor-actions");
  if (!host && actions) {
    actions.insertAdjacentHTML("beforeend", editorTimestampsHtml(timestamps.createdAt, timestamps.updatedAt));
    host = actions.querySelector(".note-timestamps");
  }
  if (!host) return;
  const model = editorTimestampsModel(timestamps.createdAt, timestamps.updatedAt);
  host.setAttribute("data-created", String(timestamps.createdAt));
  host.setAttribute("data-updated", String(timestamps.updatedAt));
  const created = host.querySelector<HTMLTimeElement>('[data-kind="created"]');
  const updated = host.querySelector<HTMLTimeElement>('[data-kind="updated"]');
  if (created) {
    created.dateTime = model.createdIso;
    created.title = model.createdTitle;
    created.dataset.tooltip = model.createdTitle;
    created.textContent = model.createdLabel;
  }
  if (updated) {
    updated.dateTime = model.updatedIso;
    updated.title = model.updatedTitle;
    updated.dataset.tooltip = model.updatedTitle;
    updated.textContent = model.updatedLabel;
  }
}

function refreshNoteAgePills() {
  const now = Date.now();
  document.querySelectorAll<HTMLTimeElement>(".note-age-pill").forEach((pill) => {
    const updatedAt = Number(pill.dataset.updated);
    if (!Number.isFinite(updatedAt)) return;
    const iso = formatIso8601(updatedAt);
    pill.dateTime = iso;
    pill.title = iso;
    pill.textContent = formatCompactRelativeTime(updatedAt, now);
  });
}

function startTimestampTicker() {
  if (timestampTicker !== null) return;
  timestampTicker = window.setInterval(() => {
    refreshEditorTimestamps();
    refreshNoteAgePills();
  }, 30_000);
}

function applyInstanceSettings(settings: InstanceSettings, overwriteLocal = false) {
  state.settings = settings;
  state.appName = settings.appName || DEFAULT_APP_NAME;
  if (settings.displayName) state.displayName = settings.displayName;
  const storage = typeof localStorage === "undefined" ? null : localStorage;
  if (overwriteLocal || !storage?.getItem(DATE_FORMAT_STORAGE_KEY)) {
    dateFormat = writeDateFormatPreference(settings.dateFormat, storage);
  }
  if (overwriteLocal || !storage?.getItem(THEME_STORAGE_KEY)) {
    themePreference = writeThemePreference(settings.theme, storage);
  } else {
    applyThemePreference(themePreference);
  }
}

function render() {
  if (
    !hydratingEditor &&
    editorBindingMatches(boundNoteId, state.selectedNoteId) &&
    (document.querySelector("#noteTitle") || document.querySelector("#noteTags") || document.querySelector("#noteSlug") || document.querySelector("#noteEditor"))
  ) {
    syncDraftFromDom();
  }
  if (state.enroll) {
    void destroyNoteEditor();
    return renderEnroll();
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
  if (state.pendingDevicePrompt) {
    void destroyNoteEditor();
    return renderDevicePrompt();
  }
  if (state.view === "settings") {
    void destroyNoteEditor();
    return renderSettings();
  }
  if (state.view === "ios-share") {
    void destroyNoteEditor();
    return renderIosShare();
  }
  if (state.preview) {
    void destroyNoteEditor();
    return renderPrintPreview();
  }
  renderApp();
}

const setupDraft = {
  appName: DEFAULT_APP_NAME,
  displayName: "",
  dateFormat: "iso" as DateFormatPreference,
  theme: "system" as ThemePreference,
  publicNotesEnabled: true,
  defaultCollectionName: "Notes",
  passkeyName: "This device",
};

function renderSetup() {
  const step = state.setupStep;
  root.innerHTML = `
    <main class="auth-shell">
      <form class="auth-card" id="setupForm">
        <p class="eyebrow">${escapeHtml(setupDraft.appName || appTitle())}</p>
        <div class="setup-steps" aria-hidden="true">
          <span class="${step >= 1 ? "active" : ""}"></span>
          <span class="${step >= 2 ? "active" : ""}"></span>
          <span class="${step >= 3 ? "active" : ""}"></span>
        </div>
        ${
          step === 1
            ? `<h1>Name this instance</h1>
        <p>These labels stay on your Worker. You can change them later in Settings.</p>
        <label>Instance title <input id="appName" name="appName" value="${escapeAttr(setupDraft.appName)}" /></label>
        <label>Your display name <input id="displayName" name="displayName" value="${escapeAttr(setupDraft.displayName)}" autocomplete="username" /></label>`
            : step === 2
              ? `<h1>Choose defaults</h1>
        <p>Match the notes app to how you already work.</p>
        <label>Date format
          <select id="setupDateFormat">
            <option value="iso" ${setupDraft.dateFormat === "iso" ? "selected" : ""}>YYYY-MM-DD</option>
            <option value="locale" ${setupDraft.dateFormat === "locale" ? "selected" : ""}>Locale short date</option>
          </select>
        </label>
        <label>Theme
          <select id="setupTheme">
            <option value="system" ${setupDraft.theme === "system" ? "selected" : ""}>System</option>
            <option value="light" ${setupDraft.theme === "light" ? "selected" : ""}>Light</option>
            <option value="dark" ${setupDraft.theme === "dark" ? "selected" : ""}>Dark</option>
          </select>
        </label>
        <label>Default collection name <input id="defaultCollectionName" value="${escapeAttr(setupDraft.defaultCollectionName)}" /></label>
        <label><input id="publicNotesEnabled" type="checkbox" ${setupDraft.publicNotesEnabled ? "checked" : ""} /> Allow public notes and collection sites</label>`
              : `<h1>Create your vault</h1>
        <p>This registers a passkey, generates a post-quantum master key in this browser, and wraps a recovery copy with a passphrase.</p>
        <label>Passkey device label <input id="passkeyName" value="${escapeAttr(setupDraft.passkeyName)}" /></label>
        <label>Recovery passphrase <input id="passphrase" name="passphrase" type="password" autocomplete="new-password" /></label>
        <label>Confirm passphrase <input id="passphrase2" name="passphrase2" type="password" autocomplete="new-password" /></label>`
        }
        <div class="setup-actions">
          ${step > 1 ? `<button id="setupBack" class="ghost" type="button">Back</button>` : ""}
          <button id="setupBtn" class="primary" type="submit">${step < 3 ? "Continue" : "Create passkey and vault"}</button>
        </div>
        <p class="status" role="alert">${state.status}</p>
      </form>
    </main>`;
  document.querySelector("#setupBack")?.addEventListener("click", () => {
    captureSetupDraft();
    state.setupStep = Math.max(1, state.setupStep - 1);
    state.status = "";
    render();
  });
  document.querySelector("#setupForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    captureSetupDraft();
    if (state.setupStep === 1) {
      if (!setupDraft.appName.trim()) return setStatus("Enter an instance title.");
      if (!setupDraft.displayName.trim()) return setStatus("Enter a display name.");
      state.setupStep = 2;
      state.status = "";
      render();
      return;
    }
    if (state.setupStep === 2) {
      if (!setupDraft.defaultCollectionName.trim()) return setStatus("Enter a default collection name.");
      state.setupStep = 3;
      state.status = "";
      render();
      return;
    }
    void runSetup();
  });
}

function captureSetupDraft() {
  const appName = document.querySelector("#appName") as HTMLInputElement | null;
  const displayName = document.querySelector("#displayName") as HTMLInputElement | null;
  const date = document.querySelector("#setupDateFormat") as HTMLSelectElement | null;
  const theme = document.querySelector("#setupTheme") as HTMLSelectElement | null;
  const collection = document.querySelector("#defaultCollectionName") as HTMLInputElement | null;
  const publicNotes = document.querySelector("#publicNotesEnabled") as HTMLInputElement | null;
  const passkeyName = document.querySelector("#passkeyName") as HTMLInputElement | null;
  if (appName) setupDraft.appName = appName.value.trim() || DEFAULT_APP_NAME;
  if (displayName) setupDraft.displayName = displayName.value.trim();
  if (date) setupDraft.dateFormat = date.value === "locale" ? "locale" : "iso";
  if (theme) setupDraft.theme = theme.value === "light" || theme.value === "dark" ? theme.value : "system";
  if (collection) setupDraft.defaultCollectionName = collection.value.trim() || "Notes";
  if (publicNotes) setupDraft.publicNotesEnabled = publicNotes.checked;
  if (passkeyName) setupDraft.passkeyName = passkeyName.value.trim() || "This device";
}

async function runSetup() {
  captureSetupDraft();
  const displayName = setupDraft.displayName.trim();
  const passphrase = (document.querySelector("#passphrase") as HTMLInputElement).value;
  const confirm = (document.querySelector("#passphrase2") as HTMLInputElement).value;
  if (!displayName) return setStatus("Enter a display name.");
  if (passphrase.length < 12) return setStatus("Use a recovery passphrase of at least 12 characters.");
  if (passphrase !== confirm) return setStatus("Passphrases do not match.");
  try {
    setStatus("Waiting for passkey…");
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/setup/register/options", {
      method: "POST",
      body: JSON.stringify({ displayName, appName: setupDraft.appName }),
    });
    const attestation = await startRegistration({ optionsJSON: options as never });
    const master = generateHybridKeypair();
    const wrapped = await wrapPrivateKeyWithPassphrase(master.secretKey, passphrase);
    const completed = await api<{ settings: InstanceSettings }>("/api/setup/complete", {
      method: "POST",
      body: JSON.stringify({
        challengeId,
        attestation,
        masterPublicKey: encodePublicKey(master.publicKey),
        recoveryWrappedPrivateKey: wrapped,
        passkeyName: setupDraft.passkeyName,
        settings: {
          appName: setupDraft.appName,
          displayName,
          dateFormat: setupDraft.dateFormat,
          theme: setupDraft.theme,
          publicNotesEnabled: setupDraft.publicNotesEnabled,
          defaultCollectionName: setupDraft.defaultCollectionName,
        },
      }),
    });
    await storeMasterSecret(master.secretKey);
    downloadRecovery(master.secretKey, wrapped);
    applyInstanceSettings(completed.settings, true);
    state.authenticated = true;
    state.needsSetup = false;
    state.masterSecret = master.secretKey;
    state.masterPublicKey = encodePublicKey(master.publicKey);
    await seedDefaultCollections(master.publicKey, master.secretKey);
    await maybeStorePrf(attestation.id, master.secretKey);
    await loadWorkspace();
    state.pendingDevicePrompt = true;
    state.status = "";
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Setup failed");
  }
}

async function seedDefaultCollections(masterPublic: Uint8Array, masterSecret: Uint8Array) {
  const publicNotesEnabled = setupDraft.publicNotesEnabled;
  for (const item of DEFAULT_COLLECTIONS) {
    const keys = await createCollectionKeys(masterPublic);
    await api("/api/collections", {
      method: "POST",
      body: JSON.stringify({
        name: item.name,
        slug: item.slug,
        description: item.description,
        publicEnabled: publicNotesEnabled && item.slug === "blog",
        wrappedDek: keys.wrappedDek,
        publicKey: keys.publicKey,
        wrappedPrivateKey: keys.wrappedPrivateKey,
      }),
    });
    void masterSecret;
  }
  const defaultName = setupDraft.defaultCollectionName.trim();
  if (defaultName && !DEFAULT_COLLECTIONS.some((item) => item.name.toLowerCase() === defaultName.toLowerCase())) {
    const keys = await createCollectionKeys(masterPublic);
    await api("/api/collections", {
      method: "POST",
      body: JSON.stringify({
        name: defaultName,
        wrappedDek: keys.wrappedDek,
        publicKey: keys.publicKey,
        wrappedPrivateKey: keys.wrappedPrivateKey,
      }),
    });
  }
}

function downloadRecovery(secretKey: Uint8Array, wrapped: PassphraseWrap) {
  const blob = new Blob(
    [JSON.stringify({ app: appTitle(), secretKey: encodeSecretKey(secretKey), wrapped }, null, 2)],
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
        <p class="eyebrow">${escapeHtml(appTitle())}</p>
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
    await restoreSelectedNote();
    await restoreEditorFromRoute();
    revealSelectedNoteInList();
    syncMobilePaneAfterBoot(Boolean(parseAppSearch(location.search).noteId));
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
    const { unwrapPrivateKeyWithPrf } = await import("../../src/shared/crypto");
    const { base64UrlToBytes } = await import("../../src/shared/bytes");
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
        <p class="eyebrow">${escapeHtml(appTitle())}</p>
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
    await restoreSelectedNote();
    await restoreEditorFromRoute();
    revealSelectedNoteInList();
    syncMobilePaneAfterBoot(Boolean(parseAppSearch(location.search).noteId));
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
    await restoreSelectedNote();
    await restoreEditorFromRoute();
    revealSelectedNoteInList();
    syncMobilePaneAfterBoot(Boolean(parseAppSearch(location.search).noteId));
    render();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Invalid recovery file");
  }
}

function iconSvg(name: "popout" | "export" | "publish" | "unpublish" | "delete" | "copy" | "settings" | "chevron" | "back"): string {
  const paths: Record<typeof name, string> = {
    back: `<path d="M15 6 9 12l6 6"/>`,
    popout: `<path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>`,
    export: `<path d="M12 4v11"/><path d="m8 11 4 4 4-4"/><path d="M5 19h14"/>`,
    publish: `<circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4a12 12 0 0 1 0 16"/><path d="M12 4a12 12 0 0 0 0 16"/>`,
    unpublish: `<circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4a12 12 0 0 1 0 16"/><path d="m5 5 14 14"/>`,
    delete: `<path d="M5 7h14"/><path d="M10 7V5h4v2"/><path d="M8 7v12h8V7"/><path d="M10 11v5"/><path d="M14 11v5"/>`,
    copy: `<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>`,
    settings: `<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>`,
    chevron: `<path d="m7 10 5 5 5-5"/>`,
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}

function committedDraftTags(): string[] {
  return parseCommittedTags(state.draftTags);
}

function setCommittedDraftTags(tags: string[]) {
  state.draftTags = formatCommittedTags(tags);
}

function tagPillsHtml(): string {
  return committedDraftTags()
    .map(
      (tag) => `
        <span class="tag-pill">
          <span>${escapeHtml(tag)}</span>
          <button type="button" class="tag-pill-remove" data-remove-tag="${escapeAttr(tag)}" aria-label="Remove tag ${escapeAttr(tag)}">×</button>
        </span>`,
    )
    .join("");
}

function paintTagPills() {
  const pills = document.querySelector("#tagPills");
  if (pills) pills.innerHTML = tagPillsHtml();
  bindTagPillRemovers();
}

function bindTagPillRemovers() {
  document.querySelectorAll("[data-remove-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      const tag = (button as HTMLElement).dataset.removeTag ?? "";
      setCommittedDraftTags(removeTagFromList(committedDraftTags(), tag));
      paintTagPills();
      markEditorDirty();
      document.querySelector<HTMLInputElement>("#noteTags")?.focus();
    });
  });
}

function commitPendingTagInput(): boolean {
  const next = addTagToList(committedDraftTags(), state.draftTagInput);
  const changed = !tagsEqual(next, committedDraftTags());
  setCommittedDraftTags(next);
  state.draftTagInput = "";
  const input = document.querySelector<HTMLInputElement>("#noteTags");
  if (input) input.value = "";
  if (changed) paintTagPills();
  return changed;
}

function visibleNotePage() {
  const notes = visibleNotes();
  const page = paginateList(notes, state.listPage, NOTES_PAGE_SIZE);
  state.listPage = page.page;
  return page;
}

function revealSelectedNoteInList() {
  if (!state.selectedNoteId || state.selectedNoteId === "new") {
    state.listPage = 1;
    return;
  }
  const index = visibleNotes().findIndex((note) => note.id === state.selectedNoteId);
  state.listPage = index >= 0 ? pageForItemIndex(index, NOTES_PAGE_SIZE) : 1;
}

function resetListPage() {
  state.listPage = 1;
}

function noteListHtml(): string {
  const page = visibleNotePage();
  return (
    page.items
      .map(
        (note) => `
          <button class="note-row ${state.selectedNoteId === note.id ? "active" : ""}" data-note="${note.id}">
            <span class="note-row-top">
              <strong>${escapeHtml(note.title || "Untitled")}</strong>
              ${noteAgePillHtml(note.updatedAt)}
            </span>
            <span>${escapeHtml(noteListExcerpt(note.markdown))}</span>
            <span class="note-date">${escapeHtml(formatDisplayDate(note.updatedAt, dateFormat))}</span>
          </button>`,
      )
      .join("") || `<p class="empty">No notes yet.</p>`
  );
}

function paginationHtml(): string {
  const page = visibleNotePage();
  const summary = page.total ? `${page.start}–${page.end} of ${page.total}` : "0 notes";
  return `
    <div class="pagination" role="navigation" aria-label="Notes pages">
      <button type="button" class="ghost page-btn" id="pagePrev" ${page.page <= 1 ? "disabled" : ""}>Prev</button>
      <span class="page-status">${summary} · Page ${page.page} of ${page.pageCount}</span>
      <button type="button" class="ghost page-btn" id="pageNext" ${page.page >= page.pageCount ? "disabled" : ""}>Next</button>
    </div>`;
}

function isMobileLayout(): boolean {
  return isMobileLayoutWidth(window.innerWidth, MOBILE_LAYOUT_MAX_WIDTH);
}

function syncMobilePaneAfterBoot(routeHasNote: boolean) {
  mobileLayoutActive = isMobileLayout();
  if (!isMobileLayout() || state.popout) {
    state.mobilePane = "collections";
    return;
  }
  if (routeHasNote || state.selectedNoteId === "new") {
    state.mobilePane = "editor";
    return;
  }
  state.mobilePane = "collections";
}

function applyMobileNav(event: MobileNavEvent) {
  if (state.popout) return;
  state.mobilePane = reduceMobileNav({ pane: state.mobilePane }, event).pane;
  syncMobilePaneDom();
}

function syncMobilePaneDom() {
  const shell = document.querySelector(".shell");
  if (!shell || state.popout) return;
  shell.setAttribute("data-mobile-pane", state.mobilePane);
}

function activeListTitle(): string {
  const collection =
    state.selectedCollectionId === "all"
      ? "All notes"
      : state.collections.find((item) => item.id === state.selectedCollectionId)?.name ?? "Notes";
  if (state.query.trim()) return `${collection} · Search`;
  return collection;
}

function tagFilterChipHtml(): string {
  if (!state.selectedTag) return "";
  const tag = state.selectedTag;
  return `<button type="button" class="tag-filter-chip" id="clearTagFilter" aria-label="Clear tag filter ${escapeAttr(tag)}"><span class="tag-filter-chip-label">#${escapeHtml(tag)}</span><span aria-hidden="true">×</span></button>`;
}

function listHeadHtml(): string {
  return `
    <header class="list-head">
      <div class="list-head-row">
        <button id="listBackBtn" class="icon-btn mobile-back" type="button" aria-label="Back to collections" title="Back">${iconSvg("back")}</button>
        <strong class="list-title">${escapeHtml(activeListTitle())}</strong>
        ${tagFilterChipHtml()}
        <button id="listNewNoteBtn" class="ghost list-new-note" type="button">New Note</button>
      </div>
      <div class="list-search-row">
        <input id="listSearch" class="search list-search" placeholder="Search notes" value="${escapeAttr(state.query)}" />
        ${state.query.trim() ? `<button id="listSearchCancel" class="ghost list-search-cancel" type="button">Cancel</button>` : ""}
      </div>
    </header>`;
}

function listPaneHtml(): string {
  return `${listHeadHtml()}<div class="note-list">${noteListHtml()}</div>${paginationHtml()}`;
}

function closestHorizontalScroller(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== document.body) {
    if (node instanceof HTMLElement) {
      const overflowX = getComputedStyle(node).overflowX;
      if ((overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") && node.scrollWidth > node.clientWidth + 1) {
        return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}

async function goMobileBack() {
  if (!isMobileLayout() || state.popout || !canSwipeBackFromPane(state.mobilePane)) return;
  if (state.mobilePane === "editor") {
    await flushPendingEdits();
    applyMobileNav({ type: "back" });
    return;
  }
  applyMobileNav({ type: "back" });
}

function bindMobileBackButtons() {
  const listBack = document.querySelector<HTMLButtonElement>("#listBackBtn");
  const editorBack = document.querySelector<HTMLButtonElement>("#editorBackBtn");
  const listNew = document.querySelector<HTMLButtonElement>("#listNewNoteBtn");
  const clearTag = document.querySelector<HTMLButtonElement>("#clearTagFilter");
  if (listBack) listBack.onclick = () => void goMobileBack();
  if (editorBack) editorBack.onclick = () => void goMobileBack();
  if (listNew) listNew.onclick = () => void startNewNote();
  if (clearTag) clearTag.onclick = () => clearSelectedTagFilter();
  bindSearchInputs();
}

function bindSearchInputs() {
  for (const selector of ["#search", "#listSearch"]) {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (!input) continue;
    input.oninput = (event) => {
      applySearchQuery((event.target as HTMLInputElement).value, input.id);
    };
  }
  const cancel = document.querySelector<HTMLButtonElement>("#listSearchCancel");
  if (cancel) cancel.onclick = () => cancelMobileSearch();
}

function applySearchQuery(query: string, sourceId?: string) {
  const listSearch = document.querySelector<HTMLInputElement>("#listSearch");
  const restoreListFocus = sourceId === "listSearch";
  const selectionStart = restoreListFocus ? (listSearch?.selectionStart ?? query.length) : null;
  state.query = query;
  resetListPage();
  syncSearchInputs(sourceId);
  refreshNoteList();
  if (restoreListFocus) {
    const next = document.querySelector<HTMLInputElement>("#listSearch");
    next?.focus();
    if (selectionStart != null) next?.setSelectionRange(selectionStart, selectionStart);
  }
  if (isMobileLayout()) applyMobileNav({ type: "search", query: state.query });
}

function syncSearchInputs(exceptId?: string) {
  for (const selector of ["#search", "#listSearch"]) {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (!input || input.id === exceptId) continue;
    if (input.value !== state.query) input.value = state.query;
  }
}

function cancelMobileSearch() {
  applySearchQuery("");
  if (isMobileLayout()) applyMobileNav({ type: "cancel-search" });
}

function syncTagFilterButtons() {
  document.querySelectorAll("[data-tag]").forEach((item) => {
    const active = (item as HTMLElement).dataset.tag === state.selectedTag;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
}

function applySelectedTag(tag: string | null) {
  state.selectedTag = tag;
  resetListPage();
  syncTagFilterButtons();
  refreshNoteList();
}

function clearSelectedTagFilter() {
  if (!state.selectedTag) return;
  applySelectedTag(null);
}

function bindSwipeBack() {
  if (swipeBackBound) return;
  swipeBackBound = true;
  document.addEventListener(
    "touchstart",
    (event) => {
      if (!isMobileLayout() || state.popout || state.view !== "notes") {
        swipeGesture = null;
        return;
      }
      if (!canSwipeBackFromPane(state.mobilePane) || event.touches.length !== 1) {
        swipeGesture = null;
        return;
      }
      const touch = event.touches[0]!;
      swipeGesture = beginSwipeGesture(
        { x: touch.clientX, y: touch.clientY },
        Boolean(closestHorizontalScroller(event.target)),
      );
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!swipeGesture || event.touches.length !== 1) return;
      const touch = event.touches[0]!;
      swipeGesture = moveSwipeGesture(swipeGesture, { x: touch.clientX, y: touch.clientY });
    },
    { passive: true },
  );
  document.addEventListener(
    "touchend",
    (event) => {
      const gesture = swipeGesture;
      swipeGesture = null;
      if (!gesture) return;
      const touch = event.changedTouches[0];
      const finished = touch ? moveSwipeGesture(gesture, { x: touch.clientX, y: touch.clientY }) : gesture;
      if (finishSwipeGesture(finished)) void goMobileBack();
    },
    { passive: true },
  );
  document.addEventListener(
    "touchcancel",
    () => {
      swipeGesture = null;
    },
    { passive: true },
  );
}

function bindMobileLayoutResize() {
  mobileLayoutActive = isMobileLayout();
  window.addEventListener("resize", () => {
    const mobile = isMobileLayout();
    if (mobile === mobileLayoutActive) {
      syncMobilePaneDom();
      return;
    }
    mobileLayoutActive = mobile;
    if (state.popout || state.view !== "notes" || !state.authenticated || !state.masterSecret) return;
    if (mobile) {
      applyMobileNav({
        type: "enter-mobile",
        hasOpenNote: Boolean(state.selectedNoteId),
      });
    }
    render();
  });
}

function bindNoteList() {
  document.querySelectorAll("[data-note]").forEach((button) => {
    button.addEventListener("click", () => void selectNote((button as HTMLElement).dataset.note!));
  });
}

function bindPagination() {
  document.querySelector("#pagePrev")?.addEventListener("click", () => {
    state.listPage = Math.max(1, state.listPage - 1);
    refreshNoteList();
  });
  document.querySelector("#pageNext")?.addEventListener("click", () => {
    state.listPage += 1;
    refreshNoteList();
  });
}

function refreshNoteList() {
  const list = document.querySelector(".list");
  if (!list) return;
  list.innerHTML = listPaneHtml();
  bindNoteList();
  bindPagination();
  bindMobileBackButtons();
}

function sidebarCollectionsHtml(): string {
  return `
    <button class="nav-item ${state.selectedCollectionId === "all" ? "active" : ""}" data-collection="all">All notes</button>
    ${state.collections
      .map(
        (collection) =>
          `<button class="nav-item ${state.selectedCollectionId === collection.id ? "active" : ""}" data-collection="${collection.id}">${escapeHtml(collection.name)}</button>`,
      )
      .join("")}`;
}

function sidebarTagsHtml(): string {
  const tags = allTags();
  return (
    tags
      .map(
        (tag) =>
          `<button class="tag ${state.selectedTag === tag ? "active" : ""}" data-tag="${escapeAttr(tag)}" aria-pressed="${state.selectedTag === tag}">#${escapeHtml(tag)}</button>`,
      )
      .join("") || `<p class="empty tight">No tags yet.</p>`
  );
}

function bindCollectionFilters() {
  document.querySelectorAll("[data-collection]").forEach((button) => {
    button.addEventListener("click", () => {
      void flushPendingEdits().then(() => {
        state.selectedCollectionId = (button as HTMLElement).dataset.collection as string;
        resetListPage();
        document.querySelectorAll("[data-collection]").forEach((item) => {
          item.classList.toggle("active", (item as HTMLElement).dataset.collection === state.selectedCollectionId);
        });
        refreshNoteList();
        if (isMobileLayout()) applyMobileNav({ type: "open-collection" });
      });
    });
  });
}

function bindTagFilters() {
  document.querySelectorAll("[data-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      const tag = (button as HTMLElement).dataset.tag!;
      const next = nextSelectedTag(state.selectedTag, tag);
      applySelectedTag(next);
      if (isMobileLayout() && next) applyMobileNav({ type: "open-tag" });
    });
  });
}

function bindSidebarSections() {
  document.querySelectorAll("[data-section]").forEach((button) => {
    button.addEventListener("click", () => {
      const section = (button as HTMLElement).dataset.section;
      if (section === "collections") state.collectionsOpen = !state.collectionsOpen;
      if (section === "tags") state.tagsOpen = !state.tagsOpen;
      const open = section === "collections" ? state.collectionsOpen : state.tagsOpen;
      button.setAttribute("aria-expanded", String(open));
      const body = document.querySelector(section === "collections" ? "#collectionsBody" : "#tagsBody");
      body?.classList.toggle("collapsed", !open);
      button.classList.toggle("collapsed", !open);
    });
  });
}

function refreshSidebarMeta() {
  const collections = document.querySelector("#collectionsBody");
  const tags = document.querySelector("#tagsBody");
  const collectionCount = document.querySelector("[data-section-count='collections']");
  const tagCount = document.querySelector("[data-section-count='tags']");
  if (collections) collections.innerHTML = sidebarCollectionsHtml();
  if (tags) tags.innerHTML = sidebarTagsHtml();
  if (collectionCount) collectionCount.textContent = String(state.collections.length);
  if (tagCount) tagCount.textContent = String(allTags().length);
  bindCollectionFilters();
  bindTagFilters();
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
  return committedDraftTags();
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
  const published = Boolean(selected?.isPublic);
  const editorHtml = `
      <section class="editor">
        ${
          editorOpen
            ? `
          <div class="editor-head">
            <div class="editor-title-row">
              ${
                state.popout
                  ? ""
                  : `<button id="editorBackBtn" class="icon-btn mobile-back" type="button" aria-label="Back to notes" title="Back">${iconSvg("back")}</button>`
              }
              <input id="noteTitle" class="title" placeholder="Title" value="${escapeAttr(state.draftTitle)}" />
              <div class="editor-actions">
                ${
                  state.popout
                    ? ""
                    : `<button id="popoutBtn" class="icon-btn" type="button" aria-label="Pop out" title="Pop out">${iconSvg("popout")}</button>`
                }
                <div class="export-menu">
                  <button id="exportBtn" class="icon-btn" type="button" aria-label="Export" title="Export" aria-haspopup="menu" aria-expanded="${exportMenu.open}" aria-controls="exportMenu">${iconSvg("export")}</button>
                  <div id="exportMenu" class="export-dropdown" role="menu" ${exportMenu.open ? "" : "hidden"}>
                    <button type="button" role="menuitem" data-export="markdown">Markdown</button>
                    <button type="button" role="menuitem" data-export="print">Print</button>
                  </div>
                  <span class="export-status" role="status" aria-live="polite"></span>
                </div>
                <button id="publishBtn" class="icon-btn ${published ? "published" : ""}" type="button" aria-label="${published ? "Unpublish" : "Publish"}" title="${published ? "Unpublish" : "Publish"}" aria-pressed="${published}">${iconSvg(published ? "unpublish" : "publish")}</button>
                <button id="deleteBtn" class="icon-btn danger" type="button" aria-label="Delete" title="Delete">${iconSvg("delete")}</button>
                <span class="save-state" data-state="${state.saveState}" role="status">${escapeHtml(saveIndicatorLabel(state.saveState))}</span>
                ${editorTimestampsMarkup(selected)}
              </div>
            </div>
            <div class="editor-meta-row">
              <label class="collection-field">
                <span>Collection</span>
                <select id="noteCollection">${collectionOptions}</select>
              </label>
              <label class="slug-field">
                <span>Short URL</span>
                <span class="slug-control">
                  <input id="noteSlug" placeholder="short-url" value="${escapeAttr(state.draftSlug)}" />
                  <button id="copySlugBtn" class="icon-btn quiet" type="button" aria-label="Copy public link" title="Copy public link">${iconSvg("copy")}</button>
                </span>
              </label>
            </div>
            <div class="tag-editor" id="tagEditor">
              <div class="tag-pills" id="tagPills">${tagPillsHtml()}</div>
              <input id="noteTags" class="tag-input" placeholder="${committedDraftTags().length ? "Add a tag" : "Add tags"}" value="${escapeAttr(state.draftTagInput)}" autocomplete="off" />
            </div>
          </div>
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
    <div class="shell" data-mobile-pane="${state.mobilePane}">
      <aside class="sidebar">
        <div class="brand-row">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true"></span>
            <strong>${escapeHtml(appTitle())}</strong>
          </div>
          <button id="settingsBtn" class="icon-btn" type="button" aria-label="Settings" title="Settings">${iconSvg("settings")}</button>
        </div>
        <input id="search" class="search" placeholder="Search notes" value="${escapeAttr(state.query)}" />
        <button id="newNoteBtn" class="primary full new-note" type="button">New Note</button>
        <section class="sidebar-section">
          <button class="section-toggle ${state.collectionsOpen ? "" : "collapsed"}" type="button" data-section="collections" aria-expanded="${state.collectionsOpen}" aria-controls="collectionsBody">
            <span class="section-label">Collections</span>
            <span class="section-count" data-section-count="collections">${state.collections.length}</span>
            ${iconSvg("chevron")}
          </button>
          <nav id="collectionsBody" class="section-body ${state.collectionsOpen ? "" : "collapsed"}">
            ${sidebarCollectionsHtml()}
          </nav>
        </section>
        <section class="sidebar-section tags-section">
          <button class="section-toggle ${state.tagsOpen ? "" : "collapsed"}" type="button" data-section="tags" aria-expanded="${state.tagsOpen}" aria-controls="tagsBody">
            <span class="section-label">Tags</span>
            <span class="section-count" data-section-count="tags">${allTags().length}</span>
            ${iconSvg("chevron")}
          </button>
          <div id="tagsBody" class="tags section-body ${state.tagsOpen ? "" : "collapsed"}">
            ${sidebarTagsHtml()}
          </div>
        </section>
      </aside>
      <section class="list">
        ${listPaneHtml()}
      </section>
      ${editorHtml}
    </div>`;

  bindSearchInputs();
  bindSidebarSections();
  bindCollectionFilters();
  bindTagFilters();
  bindNoteList();
  bindPagination();
  bindMobileBackButtons();
  document.querySelector("#newNoteBtn")?.addEventListener("click", () => void startNewNote());
  document.querySelector("#settingsBtn")?.addEventListener("click", () => {
    void flushPendingEdits().then(() => {
      state.view = "settings";
      render();
    });
  });
  document.querySelector("#popoutBtn")?.addEventListener("click", () => void popOutNote());
  bindExportMenu();
  document.querySelector("#publishBtn")?.addEventListener("click", () => void togglePublish());
  document.querySelector("#deleteBtn")?.addEventListener("click", () => void deleteNote());
  document.querySelector("#copySlugBtn")?.addEventListener("click", () => void copyShortUrl());
  document.querySelector("#fileInput")?.addEventListener("change", (event) => void attachFile(event));
  bindEditorInputs();
  bindTagEditor();
  bindEditorDropTarget();
  if (state.selectedNoteId && boundNoteId !== state.selectedNoteId) {
    bindEditorToNote(state.selectedNoteId, currentEditorFields());
  }
  void mountCurrentNoteEditor();
  if (state.popout) document.title = `${state.draftTitle || "Untitled"} · ${appTitle()}`;
}

function bindEditorInputs() {
  const onEdit = () => {
    syncDraftFromDom();
    markEditorDirty();
  };
  for (const selector of ["#noteTitle", "#noteSlug"]) {
    document.querySelector(selector)?.addEventListener("input", onEdit);
  }
  document.querySelector("#noteCollection")?.addEventListener("change", onEdit);
}

function bindTagEditor() {
  const input = document.querySelector<HTMLInputElement>("#noteTags");
  if (!input) return;
  bindTagPillRemovers();
  input.addEventListener("input", () => {
    const { committed, remainder } = consumeTagDelimiters(input.value);
    if (committed.length || remainder !== input.value) {
      if (committed.length) setCommittedDraftTags(addTagToList(committedDraftTags(), committed.join(" ")));
      input.value = remainder;
      state.draftTagInput = remainder;
      if (committed.length) {
        paintTagPills();
        markEditorDirty();
      }
      return;
    }
    state.draftTagInput = input.value;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (commitPendingTagInput()) markEditorDirty();
      return;
    }
    if (event.key === "Backspace" && !input.value) {
      const tags = committedDraftTags();
      if (!tags.length) return;
      event.preventDefault();
      setCommittedDraftTags(tags.slice(0, -1));
      paintTagPills();
      markEditorDirty();
    }
  });
  input.addEventListener("blur", () => {
    if (commitPendingTagInput()) markEditorDirty();
  });
}

async function copyShortUrl() {
  const slug = ((document.querySelector("#noteSlug") as HTMLInputElement | null)?.value || state.draftSlug).trim();
  if (!slug) {
    setStatus("Add a short URL first.");
    return;
  }
  try {
    await navigator.clipboard.writeText(`${location.origin}/${slug}`);
    const button = document.querySelector("#copySlugBtn");
    if (button) {
      button.setAttribute("title", "Copied");
      window.setTimeout(() => button.setAttribute("title", "Copy public link"), 1200);
    }
  } catch {
    setStatus("Could not copy the public link.");
  }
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
    editorMountGeneration += 1;
    await destroyNoteEditor();
    return;
  }
  hydratingEditor = true;
  const mountGeneration = ++editorMountGeneration;
  await mountNoteEditor(host, state.draftMarkdown, {
    onChange: (markdown) => {
      if (hydratingEditor) return;
      if (mountGeneration !== editorMountGeneration) return;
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
    createdAt: existing ? noteCreatedAt(existing) : draft.updatedAt,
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
  const publish = document.querySelector("#publishBtn") as HTMLButtonElement | null;
  if (title) title.value = state.draftTitle;
  if (tags) {
    tags.value = state.draftTagInput;
    tags.placeholder = committedDraftTags().length ? "Add a tag" : "Add tags";
  }
  paintTagPills();
  if (slug) slug.value = state.draftSlug;
  if (collection && state.draftCollectionId) collection.value = state.draftCollectionId;
  if (publish) {
    const published = Boolean(currentNote()?.isPublic);
    publish.classList.toggle("published", published);
    publish.setAttribute("aria-pressed", String(published));
    publish.setAttribute("aria-label", published ? "Unpublish" : "Publish");
    publish.setAttribute("title", published ? "Unpublish" : "Publish");
    publish.innerHTML = iconSvg(published ? "unpublish" : "publish");
  }
  refreshEditorTimestamps();
}

async function selectNote(id: string) {
  if (state.selectedNoteId === id) {
    if (isMobileLayout() && !state.popout) {
      applyMobileNav({ type: "select-note" });
      if (!document.querySelector("#noteEditor")) render();
    }
    return;
  }
  await flushPendingEdits();
  const note = state.decrypted.get(id);
  if (!note) return;
  hydratingEditor = true;
  state.selectedNoteId = id;
  applyDraftFromNote(note);
  bindEditorToNote(id, fieldsFromNote(note));
  state.saveState = "idle";
  if (isMobileLayout() && !state.popout) applyMobileNav({ type: "select-note" });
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
  state.draftTagInput = "";
  state.draftSlug = "";
  state.saveState = "idle";
  state.draftCollectionId =
    state.selectedCollectionId === "all" ? state.collections[0]?.id ?? "" : state.selectedCollectionId;
  bindEditorToNote("new", currentEditorFields());
  if (isMobileLayout() && !state.popout) applyMobileNav({ type: "new-note" });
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
  if (tags) state.draftTagInput = tags.value;
  if (slug) state.draftSlug = slug.value;
  if (collection) state.draftCollectionId = collection.value;
}

function captureDirtyEditorIfNeeded() {
  if (!editorBindingMatches(boundNoteId, state.selectedNoteId) || hydratingEditor) return;
  syncDraftFromDom();
  commitPendingTagInput();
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
  await flushPendingEdits();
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
    let createdAt = state.decrypted.get(targetId)?.createdAt ?? Date.now();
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
      createdAt = note.createdAt;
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
      createdAt = note.createdAt;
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
      createdAt,
      updatedAt,
    };
    state.decrypted.set(cached.id, cached);
    await putCachedNote(cached);
    const savedFields: NoteFields = {
      collectionId: draft.collectionId,
      title: draft.title,
      markdown: draft.markdown,
      tags: [...draft.tags],
      shortSlug: draft.shortSlug,
    };
    if (boundNoteId === noteId || boundNoteId === targetId) {
      syncDraftFromDom();
      editorBaseline = savedFields;
      if (!noteFieldsEqual(currentEditorFields(), savedFields)) {
        pendingDraft = null;
        markEditorDirty();
        persistAgain = true;
      } else {
        if (pendingDraft?.id === targetId || pendingDraft?.id === "new" || pendingDraft?.id === noteId) pendingDraft = null;
        editorDirty = false;
        setSaveState("saved");
      }
    } else if (pendingDraft?.id === targetId || pendingDraft?.id === "new" || pendingDraft?.id === noteId) {
      pendingDraft = null;
    }
    setStatus("");
    refreshNoteList();
    refreshSidebarMeta();
    if (state.selectedNoteId === noteId) refreshEditorTimestamps();
    if (state.selectedNoteId === noteId) void rememberSelectedNote();
    notesChannel?.postMessage({ type: "note-saved", noteId: cached.id, updatedAt, source: WINDOW_ID });
    if (state.popout && state.selectedNoteId === noteId) document.title = `${cached.title || "Untitled"} · ${appTitle()}`;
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

function applyExportMenu(event: ExportMenuEvent) {
  exportMenu = reduceExportMenu(exportMenu, event);
  paintExportMenu();
}

function paintExportMenu() {
  const button = document.querySelector("#exportBtn");
  const menu = document.querySelector("#exportMenu");
  if (button) button.setAttribute("aria-expanded", String(exportMenu.open));
  if (menu) {
    if (exportMenu.open) menu.removeAttribute("hidden");
    else menu.setAttribute("hidden", "");
  }
}

function bindExportMenu() {
  const button = document.querySelector<HTMLButtonElement>("#exportBtn");
  const menu = document.querySelector("#exportMenu");
  if (!button || !menu) return;
  paintExportMenu();
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    applyExportMenu({ type: "toggle" });
    if (exportMenu.open) menu.querySelector<HTMLButtonElement>("[role='menuitem']")?.focus();
  });
  menu.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((item) => {
    item.addEventListener("click", () => {
      const action = item.dataset.export;
      applyExportMenu({ type: "select" });
      if (action === "markdown") void copyNoteMarkdown();
      if (action === "print") void printNote();
    });
  });
  menu.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("[role='menuitem']")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const delta = key === "ArrowDown" ? 1 : -1;
      const next = items[(index + delta + items.length) % items.length];
      next?.focus();
    }
    if (key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    }
    if (key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  });
}

function showExportStatus(message: string) {
  const el = document.querySelector(".export-status");
  if (el) el.textContent = message;
  if (exportStatusTimer !== null) window.clearTimeout(exportStatusTimer);
  exportStatusTimer = window.setTimeout(() => {
    const current = document.querySelector(".export-status");
    if (current) current.textContent = "";
    exportStatusTimer = null;
  }, 1600);
}

async function copyNoteMarkdown() {
  syncDraftFromDom();
  const markdown = noteMarkdownForExport(state.draftTitle, state.draftMarkdown);
  const copied = await copyTextToClipboard(markdown, navigator.clipboard, fallbackCopyWithTextarea);
  if (copied) {
    showExportStatus(EXPORT_COPIED_LABEL);
    return;
  }
  setStatus(EXPORT_COPY_FAILED_LABEL);
}

async function persistedNoteIdForWindow(): Promise<string | null> {
  await flushPendingEdits();
  if (state.selectedNoteId === "new") await persistCurrentNote();
  const noteId = state.selectedNoteId;
  if (!noteId || noteId === "new") return null;
  return noteId;
}

async function popOutNote() {
  const noteId = await persistedNoteIdForWindow();
  if (!noteId) return setStatus("Could not pop out this note yet.");
  window.open(buildPopoutUrl(noteId), popoutWindowName(noteId), POPOUT_WINDOW_FEATURES);
}

async function printNote() {
  const noteId = await persistedNoteIdForWindow();
  if (!noteId) return setStatus("Could not print this note yet.");
  const url = buildPrintPreviewUrl(noteId);
  const name = printPreviewWindowName(noteId);
  const opened = window.open(url, name, POPOUT_WINDOW_FEATURES);
  if (opened) {
    try {
      opened.location.href = url;
    } catch {
      // The preview window may still be loading the first navigation.
    }
    opened.focus();
  }
}

function waitForImage(image: HTMLImageElement): Promise<void> {
  if (image.complete) return Promise.resolve();
  return new Promise((resolve) => {
    image.addEventListener("load", () => resolve(), { once: true });
    image.addEventListener("error", () => resolve(), { once: true });
  });
}

async function preparePrintPreview() {
  const images = [...document.querySelectorAll<HTMLImageElement>(".print-preview-body img")];
  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src") || "";
      image.src = await resolveEditorImageUrl(src);
    }),
  );
  await Promise.all(images.map((image) => waitForImage(image)));
  if (state.print && !printPreviewStarted) {
    printPreviewStarted = true;
    window.setTimeout(() => window.print(), 50);
  }
}

function renderPrintPreview() {
  const selected = currentNote();
  if (selected && boundNoteId !== selected.id) {
    applyDraftFromNote(selected);
    bindEditorToNote(selected.id, fieldsFromNote(selected));
  }
  if (!selected && state.selectedNoteId) {
    root.innerHTML = `<main class="print-preview"><p class="status">This note is not available.</p></main>`;
    return;
  }
  if (!selected) {
    root.innerHTML = `<main class="print-preview"><p class="status">Select a note to print.</p></main>`;
    return;
  }
  const preview = notePreviewContent(state.draftTitle || selected.title, state.draftMarkdown || selected.markdown);
  root.innerHTML = `
    <main class="print-preview">
      <article class="print-preview-article">
        <h1>${escapeHtml(preview.title)}</h1>
        <div class="markdown print-preview-body">${renderMarkdown(preview.body)}</div>
      </article>
    </main>`;
  document.title = `${preview.title} · ${appTitle()}`;
  void preparePrintPreview();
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
  if (isMobileLayout() && !state.popout) applyMobileNav({ type: "delete-note" });
  render();
}

function bindGlobalEditorEvents() {
  if (globalsBound) return;
  globalsBound = true;
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && exportMenu.open) {
      event.preventDefault();
      applyExportMenu({ type: "escape" });
      document.querySelector<HTMLButtonElement>("#exportBtn")?.focus();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveNote();
    }
  });
  document.addEventListener("click", (event) => {
    if (!exportMenu.open) return;
    const target = event.target;
    if (target instanceof Element && target.closest(".export-menu")) return;
    applyExportMenu({ type: "outside" });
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
        refreshEditorTimestamps();
      }
    }
    if (state.preview) {
      render();
      return;
    }
    refreshNoteList();
    refreshSidebarMeta();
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
  refreshSidebarMeta();
  if (!applyToEditor) return;
  const note = state.decrypted.get(noteId);
  if (!note) return;
  applyDraftFromNote(note);
  bindEditorToNote(note.id, fieldsFromNote(note));
  hydratingEditor = true;
  applyDraftFieldsToDom(note);
  hydratingEditor = false;
  setSaveState("saved");
  refreshEditorTimestamps();
  if (state.preview) render();
}

function applyDraftFieldsToDom(note: CachedNote) {
  const title = document.querySelector("#noteTitle") as HTMLInputElement | null;
  const tags = document.querySelector("#noteTags") as HTMLInputElement | null;
  const slug = document.querySelector("#noteSlug") as HTMLInputElement | null;
  const collection = document.querySelector("#noteCollection") as HTMLSelectElement | null;
  if (title) title.value = note.title;
  setNoteEditorMarkdown(note.markdown);
  if (tags) {
    tags.value = "";
    tags.placeholder = note.tags.length ? "Add a tag" : "Add tags";
  }
  paintTagPills();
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

function renderDevicePrompt() {
  root.innerHTML = `
    <main class="auth-shell">
      <section class="auth-card">
        <p class="eyebrow">${escapeHtml(appTitle())}</p>
        <h1>Add another device</h1>
        <p>If this browser does not sync passkeys, enroll a phone or another computer now. You can also do this later in Settings.</p>
        <div class="setup-actions">
          <button id="addDeviceNow" class="primary">Add a device</button>
          <button id="skipDevice" class="ghost">Skip for now</button>
        </div>
      </section>
    </main>`;
  document.querySelector("#addDeviceNow")?.addEventListener("click", () => {
    state.pendingDevicePrompt = false;
    state.view = "settings";
    render();
  });
  document.querySelector("#skipDevice")?.addEventListener("click", () => {
    state.pendingDevicePrompt = false;
    render();
  });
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
        <h2>Instance</h2>
        <form id="instanceForm">
          <label>Instance title <input name="appName" value="${escapeAttr(state.settings.appName)}" /></label>
          <label>Display name <input name="displayName" value="${escapeAttr(state.displayName || "")}" /></label>
          <label>Default collection name <input name="defaultCollectionName" value="${escapeAttr(state.settings.defaultCollectionName)}" /></label>
          <label><input type="checkbox" name="publicNotesEnabled" ${state.settings.publicNotesEnabled ? "checked" : ""} /> Allow public notes and collection sites</label>
          <button class="primary" type="submit">Save instance settings</button>
        </form>
      </section>
      <section>
        <h2>Display</h2>
        <label>Date format
          <select id="dateFormat">
            <option value="iso" ${dateFormat === "iso" ? "selected" : ""}>YYYY-MM-DD</option>
            <option value="locale" ${dateFormat === "locale" ? "selected" : ""}>Locale short date (${escapeHtml(formatDisplayDate(Date.now(), "locale"))})</option>
          </select>
        </label>
        <label>Theme
          <select id="themePreference">
            <option value="system" ${themePreference === "system" ? "selected" : ""}>System</option>
            <option value="light" ${themePreference === "light" ? "selected" : ""}>Light</option>
            <option value="dark" ${themePreference === "dark" ? "selected" : ""}>Dark</option>
          </select>
        </label>
        <p class="settings-help">Dates use your local calendar day so they do not shift across time zones.</p>
      </section>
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
        <h2>Devices / Passkeys</h2>
        <p class="settings-help">Add a phone by scanning a QR code, or send the enrollment link to another computer. The encryption key travels only in the URL fragment, which never reaches the server.</p>
        <label>Device label <input id="passkeyName" value="This device" /></label>
        <div class="setup-actions">
          <button id="addPasskeyBtn" class="primary">Add a passkey on this device</button>
          <button id="addDeviceBtn" class="ghost">Add another device</button>
        </div>
        <div id="enrollInvite"></div>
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
  document.querySelector("#addDeviceBtn")?.addEventListener("click", () => void createDeviceInvite());
  document.querySelector("#instanceForm")?.addEventListener("submit", (event) => void saveInstanceSettings(event));
  document.querySelector("#themePreference")?.addEventListener("change", (event) => {
    themePreference = writeThemePreference(
      ((event.target as HTMLSelectElement).value === "light" || (event.target as HTMLSelectElement).value === "dark"
        ? (event.target as HTMLSelectElement).value
        : "system") as ThemePreference,
      localStorage,
    );
    void api("/api/settings", { method: "PATCH", body: JSON.stringify({ theme: themePreference }) });
  });
  document.querySelector("#newCollection")?.addEventListener("submit", (event) => void createCollection(event));
  document.querySelectorAll(".collection-form[data-id]").forEach((form) => {
    form.addEventListener("submit", (event) => void saveCollection(event));
  });
  document.querySelector("#tokenForm")?.addEventListener("submit", (event) => void createToken(event));
  document.querySelector("#dateFormat")?.addEventListener("change", (event) => {
    dateFormat = writeDateFormatPreference(
      (event.target as HTMLSelectElement).value === "locale" ? "locale" : "iso",
      localStorage,
    );
    void api("/api/settings", { method: "PATCH", body: JSON.stringify({ dateFormat }) });
    void refreshSettingsLists();
  });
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
          `<div class="token-row"><span>${escapeHtml(token.name)} · ${token.scopes.join("+")} · last used ${token.lastUsedAt ? escapeHtml(formatDisplayDateTime(token.lastUsedAt, dateFormat)) : "never"} ${token.revokedAt ? "· revoked" : ""}</span>${token.revokedAt ? "" : `<button data-revoke="${token.id}">Revoke</button>`}</div>`,
      )
      .join("");
    list.querySelectorAll("[data-revoke]").forEach((button) => {
      button.addEventListener("click", async () => {
        await api(`/api/tokens/${(button as HTMLElement).dataset.revoke}`, { method: "DELETE" });
        await refreshSettingsLists();
      });
    });
  }
  const passkeys = await api<{
    passkeys: { id: string; name: string | null; created_at: number; last_used_at: number | null }[];
  }>("/api/auth/passkeys");
  const passkeyList = document.querySelector("#passkeyList");
  if (passkeyList) {
    passkeyList.innerHTML = passkeys.passkeys
      .map(
        (passkey) => `
        <div class="passkey-row">
          <div>
            <strong>${escapeHtml(passkey.name || "Passkey")}</strong>
            <div class="passkey-meta">Added ${escapeHtml(formatDisplayDateTime(passkey.created_at, dateFormat))} · last used ${passkey.last_used_at ? escapeHtml(formatDisplayDateTime(passkey.last_used_at, dateFormat)) : "never"}</div>
          </div>
          <button data-rename="${escapeAttr(passkey.id)}">Rename</button>
          <button data-delete="${escapeAttr(passkey.id)}" ${passkeys.passkeys.length <= 1 ? "disabled" : ""}>Delete</button>
        </div>`,
      )
      .join("");
    passkeyList.querySelectorAll("[data-rename]").forEach((button) => {
      button.addEventListener("click", async () => {
        const id = (button as HTMLElement).dataset.rename!;
        const current = passkeys.passkeys.find((item) => item.id === id);
        const name = prompt("Passkey name", current?.name || "Passkey")?.trim();
        if (!name) return;
        await api(`/api/auth/passkeys/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
        await refreshSettingsLists();
      });
    });
    passkeyList.querySelectorAll("[data-delete]").forEach((button) => {
      button.addEventListener("click", async () => {
        const id = (button as HTMLElement).dataset.delete!;
        try {
          await api(`/api/auth/passkeys/${id}`, { method: "DELETE" });
          await refreshSettingsLists();
        } catch (err) {
          setStatus(err instanceof Error ? err.message : "Could not delete passkey");
        }
      });
    });
  }
}

async function saveInstanceSettings(event: Event) {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  const data = new FormData(form);
  const saved = await api<{ settings: InstanceSettings }>("/api/settings", {
    method: "PATCH",
    body: JSON.stringify({
      appName: data.get("appName"),
      displayName: data.get("displayName"),
      defaultCollectionName: data.get("defaultCollectionName"),
      publicNotesEnabled: data.get("publicNotesEnabled") === "on",
      dateFormat,
      theme: themePreference,
    }),
  });
  applyInstanceSettings(saved.settings, true);
  document.title = appTitle();
  setStatus("Instance settings saved.");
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
    const name = (document.querySelector("#passkeyName") as HTMLInputElement | null)?.value.trim() || "This device";
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/auth/register/options", {
      method: "POST",
      body: "{}",
    });
    const attestation = await startRegistration({ optionsJSON: options as never });
    await api("/api/auth/register/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId, attestation, name }),
    });
    await refreshSettingsLists();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not add passkey");
  }
}

async function createDeviceInvite() {
  if (!state.masterSecret) return setStatus("Unlock this device before adding another.");
  try {
    const wrapKey = randomBytes(32);
    const wrappedMasterKey = await wrapMasterSecretForEnrollment(state.masterSecret, wrapKey);
    const created = await api<{ id: string; token: string; expiresAt: number }>("/api/auth/enrollments", {
      method: "POST",
      body: JSON.stringify({ wrappedMasterKey }),
    });
    const wrapKeyB64 = bytesToBase64Url(wrapKey);
    const link = buildEnrollUrl(location.origin, created.token, wrapKeyB64);
    const qr = renderSVG(link, { pixelSize: 6, border: 2, whiteColor: "#ffffff", blackColor: "#1c1916" });
    const box = document.querySelector("#enrollInvite");
    if (box) {
      box.innerHTML = `
        <div class="enroll-qr" aria-label="Enrollment QR code">${qr}</div>
        <label class="copy-field">Enrollment link
          <input id="enrollLink" readonly value="${escapeAttr(link)}" />
        </label>
        <label class="copy-field">Manual code
          <input id="enrollCode" readonly value="${escapeAttr(created.token)}" />
        </label>
        <p class="settings-help">This invite expires in 10 minutes and can be used once. Copy the full link so the other device also receives the encryption key in the fragment.</p>
        <div class="setup-actions">
          <button id="copyEnrollLink" class="primary" type="button">Copy link</button>
          <button id="revokeEnroll" class="ghost" type="button">Revoke invite</button>
        </div>`;
      document.querySelector("#copyEnrollLink")?.addEventListener("click", () => {
        void copyTextToClipboard(link, navigator.clipboard, fallbackCopyWithTextarea).then((ok) =>
          setStatus(ok ? "Enrollment link copied." : "Could not copy link."),
        );
      });
      document.querySelector("#revokeEnroll")?.addEventListener("click", async () => {
        await api(`/api/auth/enrollments/${created.id}`, { method: "DELETE" });
        box.innerHTML = "";
        setStatus("Enrollment invite revoked.");
      });
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not create enrollment invite");
  }
}

function renderEnroll() {
  const enroll = state.enroll!;
  root.innerHTML = `
    <main class="auth-shell">
      <form class="auth-card" id="enrollForm">
        <p class="eyebrow">${escapeHtml(appTitle())}</p>
        <h1>Add this device</h1>
        <p>Register a passkey for this phone or computer. If the invite link included the encryption fragment, this device can unlock notes immediately.</p>
        <label>Device label <input id="enrollDeviceName" value="New device" /></label>
        <label>Manual code <input id="enrollToken" value="${escapeAttr(enroll.token)}" /></label>
        ${enroll.wrapKey ? "" : `<p class="settings-help">This link is missing the encryption fragment. After the passkey is created you will unlock with the recovery passphrase.</p>`}
        <button class="primary" type="submit">Create passkey and sign in</button>
        <p class="status" role="alert">${state.status}</p>
      </form>
    </main>`;
  document.querySelector("#enrollForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void completeEnrollment();
  });
  void api<{ ok: boolean; appName: string }>(`/api/enroll/${encodeURIComponent(enroll.token)}`)
    .then((status) => {
      if (status.appName) {
        state.appName = status.appName;
        const eyebrow = document.querySelector(".eyebrow");
        if (eyebrow) eyebrow.textContent = status.appName;
      }
    })
    .catch((err) => setStatus(err instanceof Error ? err.message : "Enrollment invite is invalid or expired"));
}

async function completeEnrollment() {
  const enroll = state.enroll;
  if (!enroll) return;
  const token = (document.querySelector("#enrollToken") as HTMLInputElement).value.trim() || enroll.token;
  const name = (document.querySelector("#enrollDeviceName") as HTMLInputElement).value.trim() || "New device";
  try {
    setStatus("Waiting for passkey…");
    const { challengeId, options } = await api<{ challengeId: string; options: unknown }>("/api/enroll/register/options", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    const attestation = await startRegistration({ optionsJSON: options as never });
    const completed = await api<{ wrappedMasterKey: AesGcmBlob }>("/api/enroll/complete", {
      method: "POST",
      body: JSON.stringify({ token, challengeId, attestation, name }),
    });
    state.authenticated = true;
    state.enroll = null;
    history.replaceState({}, "", "/");
    if (enroll.wrapKey) {
      const secret = await unwrapMasterSecretFromEnrollment(completed.wrappedMasterKey, base64UrlToBytes(enroll.wrapKey));
      await storeMasterSecret(secret);
      state.masterSecret = secret;
      await loadWorkspace();
      render();
      return;
    }
    renderUnlock();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not enroll this device");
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
        <li>In ${escapeHtml(appTitle())} Settings, mint a <strong>write</strong> API token. Copy it once.</li>
        <li>Open the Shortcuts app on iPhone and create a shortcut named <strong>Save to ${escapeHtml(appTitle())}</strong>.</li>
        <li>Enable <strong>Show in Share Sheet</strong> and accept Text, URLs, and Files.</li>
        <li>Add action <strong>Get Contents of URL</strong>:
          <ul>
            <li>URL: <code>${escapeHtml(location.origin)}/api/v1/notes</code></li>
            <li>Method: POST</li>
            <li>Headers: <code>Authorization: Bearer YOUR_TOKEN</code> and <code>Content-Type: application/json</code></li>
            <li>JSON body: <code>collection</code> = <code>paper-trail</code>, <code>title</code> = Shortcut Input name or “Shared”, <code>markdown</code> = Shortcut Input, <code>tags</code> = receipt if it is a receipt.</li>
          </ul>
        </li>
        <li>If the share includes a file, add a second <strong>Get Contents of URL</strong> to <code>${escapeHtml(location.origin)}/api/v1/attachments</code> as multipart form with <code>collection</code> and <code>file</code>.</li>
        <li>Save. From Safari, Photos, or Mail, tap Share → Save to ${escapeHtml(appTitle())}.</li>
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
  root.innerHTML = `<main class="auth-shell"><section class="auth-card"><h1>${escapeHtml(appTitle())}</h1><p>${escapeHtml(err instanceof Error ? err.message : "Offline")}</p><p>${cached.length} cached notes available after unlock.</p></section></main>`;
});
