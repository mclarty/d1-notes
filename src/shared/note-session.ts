export interface NoteFields {
  collectionId: string;
  title: string;
  markdown: string;
  tags: string[];
  shortSlug: string | null;
}

export interface CapturedNoteDraft extends NoteFields {
  id: string;
  updatedAt: number;
}

export interface NoteRecordSnapshot extends NoteFields {
  id: string;
  updatedAt: number;
}

export function cloneNoteFields(fields: NoteFields): NoteFields {
  return {
    collectionId: fields.collectionId,
    title: fields.title,
    markdown: fields.markdown,
    tags: [...fields.tags],
    shortSlug: fields.shortSlug,
  };
}

export function noteFieldsEqual(a: NoteFields, b: NoteFields): boolean {
  return (
    a.collectionId === b.collectionId &&
    a.title === b.title &&
    a.markdown === b.markdown &&
    a.shortSlug === b.shortSlug &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, index) => tag === b.tags[index])
  );
}

export function captureNoteDraft(noteId: string, fields: NoteFields, updatedAt = Date.now()): CapturedNoteDraft {
  if (!noteId) throw new Error("Cannot capture a draft without a note id.");
  return {
    id: noteId,
    ...cloneNoteFields(fields),
    updatedAt,
  };
}

export function persistTargetId(draft: { id: string }): string {
  if (!draft.id) throw new Error("Refusing to persist a draft without a note id.");
  return draft.id;
}

export function editorBindingMatches(boundNoteId: string | null, selectedNoteId: string | null): boolean {
  return Boolean(boundNoteId && selectedNoteId && boundNoteId === selectedNoteId);
}

export function shouldAcceptEditorChange(options: {
  hydrating: boolean;
  boundNoteId: string | null;
  selectedNoteId: string | null;
  next: NoteFields;
  baseline: NoteFields | null;
}): boolean {
  if (options.hydrating) return false;
  if (!editorBindingMatches(options.boundNoteId, options.selectedNoteId)) return false;
  if (options.baseline && noteFieldsEqual(options.next, options.baseline)) return false;
  return true;
}

export function shouldPersistDraft(draft: CapturedNoteDraft, baseline: NoteFields | null, userEdited: boolean): boolean {
  if (!userEdited) return false;
  if (!draft.id) return false;
  if (baseline && noteFieldsEqual(draft, baseline)) return false;
  return true;
}

export function noteListExcerpt(markdown: string, max = 90): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\\([\\`*_{}\[\]()#+\-.!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export class NoteSwitchSession {
  readonly notes = new Map<string, NoteRecordSnapshot>();
  readonly puts: Array<{ id: string; title: string; markdown: string; updatedAt: number }> = [];
  selectedNoteId: string | null = null;
  boundNoteId: string | null = null;
  editor: NoteFields | null = null;
  dirty = false;
  hydrating = false;
  pending: CapturedNoteDraft | null = null;
  baseline: NoteFields | null = null;

  seed(note: NoteRecordSnapshot) {
    this.notes.set(note.id, { ...note, tags: [...note.tags] });
  }

  select(noteId: string) {
    this.flushPending();
    const note = this.notes.get(noteId);
    if (!note) throw new Error(`Unknown note ${noteId}`);
    this.hydrating = true;
    this.selectedNoteId = noteId;
    this.boundNoteId = noteId;
    this.editor = cloneNoteFields(note);
    this.baseline = cloneNoteFields(note);
    this.dirty = false;
    this.pending = null;
    this.hydrating = false;
  }

  syncFromEditorDom(domNoteId: string | null, fields: NoteFields) {
    if (!editorBindingMatches(domNoteId, this.selectedNoteId) || this.boundNoteId !== this.selectedNoteId) {
      return false;
    }
    this.editor = cloneNoteFields(fields);
    return true;
  }

  edit(fields: Partial<NoteFields>) {
    if (!this.selectedNoteId || !this.editor || this.hydrating) return;
    if (!editorBindingMatches(this.boundNoteId, this.selectedNoteId)) return;
    this.editor = { ...this.editor, ...fields, tags: fields.tags ? [...fields.tags] : [...this.editor.tags] };
    if (!shouldAcceptEditorChange({
      hydrating: this.hydrating,
      boundNoteId: this.boundNoteId,
      selectedNoteId: this.selectedNoteId,
      next: this.editor,
      baseline: this.baseline,
    })) {
      this.dirty = false;
      this.pending = null;
      return;
    }
    this.dirty = true;
    this.pending = captureNoteDraft(this.boundNoteId!, this.editor);
  }

  flushPending() {
    const draft = this.pending;
    const edited = this.dirty;
    this.pending = null;
    this.dirty = false;
    if (!draft) return;
    const targetId = persistTargetId(draft);
    const current = this.notes.get(targetId);
    if (!current) return;
    if (!shouldPersistDraft(draft, current, edited)) return;
    const updatedAt = draft.updatedAt;
    this.notes.set(targetId, {
      id: targetId,
      collectionId: draft.collectionId,
      title: draft.title,
      markdown: draft.markdown,
      tags: [...draft.tags],
      shortSlug: draft.shortSlug,
      updatedAt,
    });
    this.puts.push({ id: targetId, title: draft.title, markdown: draft.markdown, updatedAt });
  }
}
