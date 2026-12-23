import { describe, expect, it } from "vitest";
import {
  decodePublicKey,
  decryptJson,
  encodePublicKey,
  encryptJson,
  generateDek,
  generateHybridKeypair,
  unwrapKeyWithSecret,
  wrapKeyToPublic,
  aesGcmEncrypt,
} from "../../src/shared/crypto";
import type { NoteEnvelopeKem, NotePayload } from "../../src/shared/types";

describe("per-collection keys and bot crypto flows", () => {
  it("lets the owner unwrap a collection DEK and read a DEK-encrypted note", async () => {
    const master = generateHybridKeypair();
    const collectionDek = generateDek();
    const wrappedDek = await wrapKeyToPublic(master.publicKey, collectionDek);
    const ownerDek = await unwrapKeyWithSecret(master.secretKey, wrappedDek);

    const payload: NotePayload = { title: "Invoice", markdown: "Total 40", tags: ["receipt"] };
    const blob = await encryptJson(ownerDek, payload);
    const read = await decryptJson<NotePayload>(collectionDek, blob);
    expect(read).toEqual(payload);
  });

  it("lets a bot write with the collection public key and the owner read it", async () => {
    const master = generateHybridKeypair();
    const collectionDek = generateDek();
    const collectionKeys = generateHybridKeypair();
    const wrappedPrivate = await aesGcmEncrypt(collectionDek, collectionKeys.secretKey);
    const wrappedDek = await wrapKeyToPublic(master.publicKey, collectionDek);

    // Bot/Worker path: encrypt to the collection public key only.
    const noteKey = generateDek();
    const payload: NotePayload = { title: "Shared receipt", markdown: "from iOS", tags: ["receipt"] };
    const blob = await encryptJson(noteKey, payload);
    const envelope: NoteEnvelopeKem = {
      kind: "kem",
      alg: "AES-256-GCM",
      wrappedNoteKey: await wrapKeyToPublic(decodePublicKey(encodePublicKey(collectionKeys.publicKey)), noteKey),
      recipient: "collection",
    };

    const ownerDek = await unwrapKeyWithSecret(master.secretKey, wrappedDek);
    const { aesGcmDecrypt } = await import("../../src/shared/crypto");
    const collectionSecret = await aesGcmDecrypt(ownerDek, wrappedPrivate);
    const recoveredNoteKey = await unwrapKeyWithSecret(collectionSecret, envelope.wrappedNoteKey);
    const recovered = await decryptJson<NotePayload>(recoveredNoteKey, blob);
    expect(recovered).toEqual(payload);
  });

  it("lets a read-scoped bot decrypt with an exported collection DEK bundle", async () => {
    const dek = generateDek();
    const payload: NotePayload = { title: "Local decrypt", markdown: "ok", tags: [] };
    const blob = await encryptJson(dek, payload);
    const bundle = { collectionDeks: { col1: dek } };
    const read = await decryptJson<NotePayload>(bundle.collectionDeks.col1, blob);
    expect(read.title).toBe("Local decrypt");
  });
});
