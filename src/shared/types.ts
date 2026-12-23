import type { AesGcmBlob, PassphraseWrap, WrappedKey } from "./crypto";

export type TokenScope = "read" | "write";

export interface NotePayload {
  title: string;
  markdown: string;
  tags: string[];
}

export interface NoteEnvelopeDek {
  kind: "dek";
  alg: "AES-256-GCM";
}

export interface NoteEnvelopeKem {
  kind: "kem";
  alg: "AES-256-GCM";
  wrappedNoteKey: WrappedKey;
  recipient: "collection" | "master";
}

export type NoteEnvelope = NoteEnvelopeDek | NoteEnvelopeKem;

export interface CollectionRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  publicEnabled: boolean;
  wrappedDek: WrappedKey;
  publicKey: string;
  wrappedPrivateKey: AesGcmBlob;
  createdAt: number;
  updatedAt: number;
}

export interface NoteRecord {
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

export interface AttachmentRecord {
  id: string;
  noteId: string | null;
  collectionId: string;
  filenameCiphertext: string;
  filenameIv: string;
  contentType: string;
  size: number;
  iv: string;
  envelope: NoteEnvelope;
  createdAt: number;
}

export interface TokenRecord {
  id: string;
  name: string;
  scopes: TokenScope[];
  collectionIds: string[] | null;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export interface RecoveryBundle {
  publicKey: string;
  wrappedPrivateKey: PassphraseWrap;
}

export const DEFAULT_COLLECTIONS = [
  { name: "Paper Trail", slug: "paper-trail", description: "Receipts, invoices, and records." },
  { name: "CIA Books", slug: "cia-books", description: "Reading notes and source material." },
  { name: "Work", slug: "work", description: "Work notes and drafts." },
  { name: "Blog", slug: "blog", description: "Public writing." },
  { name: "Personal", slug: "personal", description: "Personal notes." },
] as const;
