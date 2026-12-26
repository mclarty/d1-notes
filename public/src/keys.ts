import {
  decodePublicKey,
  decodeSecretKey,
  decryptJson,
  encodePublicKey,
  encodeSecretKey,
  encryptJson,
  generateDek,
  generateHybridKeypair,
  parseWrappedKey,
  unwrapKeyWithSecret,
  wrapKeyToPublic,
  aesGcmAlgorithm,
  aesGcmDecrypt,
  aesGcmEncrypt,
  type AesGcmBlob,
  type WrappedKey,
} from "../../src/shared/crypto";
import { base64ToBytes, bytesToBase64, bytesToBase64Url, base64UrlToBytes, toArrayBuffer } from "../../src/shared/bytes";
import type { NoteEnvelope, NotePayload } from "../../src/shared/types";
import { kvGet, kvSet } from "./idb";

const DEVICE_KEY = "device-aes";
const WRAPPED_MASTER = "wrapped-master-sk";

async function getDeviceKey(): Promise<CryptoKey> {
  const existing = await kvGet<CryptoKey>(DEVICE_KEY);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await kvSet(DEVICE_KEY, key);
  return key;
}

export async function storeMasterSecret(secretKey: Uint8Array): Promise<void> {
  const key = await getDeviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(aesGcmAlgorithm(iv), key, toArrayBuffer(secretKey));
  await kvSet(WRAPPED_MASTER, { iv: bytesToBase64Url(iv), ciphertext: bytesToBase64Url(new Uint8Array(ciphertext)) });
}

export async function loadMasterSecret(): Promise<Uint8Array | null> {
  const wrapped = await kvGet<{ iv: string; ciphertext: string }>(WRAPPED_MASTER);
  if (!wrapped) return null;
  const key = await getDeviceKey();
  const plaintext = await crypto.subtle.decrypt(
    aesGcmAlgorithm(base64UrlToBytes(wrapped.iv)),
    key,
    toArrayBuffer(base64UrlToBytes(wrapped.ciphertext)),
  );
  return new Uint8Array(plaintext);
}

export async function clearMasterSecret(): Promise<void> {
  await kvSet(WRAPPED_MASTER, null);
}

export async function wrapMasterSecretForEnrollment(secretKey: Uint8Array, wrapKey: Uint8Array): Promise<AesGcmBlob> {
  return aesGcmEncrypt(wrapKey, secretKey);
}

export async function unwrapMasterSecretFromEnrollment(blob: AesGcmBlob, wrapKey: Uint8Array): Promise<Uint8Array> {
  return aesGcmDecrypt(wrapKey, blob);
}

export async function createCollectionKeys(masterPublic: Uint8Array) {
  const dek = generateDek();
  const collectionKeys = generateHybridKeypair();
  const wrappedDek = await wrapKeyToPublic(masterPublic, dek);
  const wrappedPrivateKey = await aesGcmEncrypt(dek, collectionKeys.secretKey);
  return {
    dek,
    publicKey: encodePublicKey(collectionKeys.publicKey),
    wrappedDek,
    wrappedPrivateKey,
    secretKey: collectionKeys.secretKey,
  };
}

export async function unwrapCollectionDek(masterSecret: Uint8Array, wrappedDek: WrappedKey): Promise<Uint8Array> {
  return unwrapKeyWithSecret(masterSecret, wrappedDek);
}

export async function unwrapCollectionSecret(dek: Uint8Array, wrappedPrivateKey: AesGcmBlob): Promise<Uint8Array> {
  return aesGcmDecrypt(dek, wrappedPrivateKey);
}

export async function encryptNoteWithDek(dek: Uint8Array, payload: NotePayload) {
  const blob = await encryptJson(dek, payload);
  return { ...blob, envelope: { kind: "dek", alg: "AES-256-GCM" } as const };
}

export async function decryptNotePayload(
  envelope: NoteEnvelope,
  blob: AesGcmBlob,
  dek: Uint8Array,
  collectionSecret: Uint8Array,
  masterSecret: Uint8Array,
): Promise<NotePayload> {
  if (envelope.kind === "dek") {
    return decryptJson<NotePayload>(dek, blob);
  }
  const recipientSecret = envelope.recipient === "master" ? masterSecret : collectionSecret;
  const noteKey = await unwrapKeyWithSecret(recipientSecret, envelope.wrappedNoteKey);
  return decryptJson<NotePayload>(noteKey, blob);
}

export async function encryptAttachment(dek: Uint8Array, bytes: Uint8Array, filename: string) {
  const fileBlob = await aesGcmEncrypt(dek, bytes);
  const nameBlob = await aesGcmEncrypt(dek, new TextEncoder().encode(filename));
  return { fileBlob, nameBlob, envelope: { kind: "dek", alg: "AES-256-GCM" } as const };
}

async function attachmentKey(
  envelope: NoteEnvelope,
  dek: Uint8Array,
  collectionSecret: Uint8Array,
  masterSecret: Uint8Array,
): Promise<Uint8Array> {
  if (envelope.kind !== "kem") return dek;
  const recipientSecret = envelope.recipient === "master" ? masterSecret : collectionSecret;
  return unwrapKeyWithSecret(recipientSecret, envelope.wrappedNoteKey);
}

export async function decryptAttachment(
  envelope: NoteEnvelope,
  dek: Uint8Array,
  collectionSecret: Uint8Array,
  masterSecret: Uint8Array,
  iv: string,
  ciphertextBase64: string,
): Promise<Uint8Array> {
  const ciphertext = bytesToBase64Url(base64ToBytes(ciphertextBase64));
  const key = await attachmentKey(envelope, dek, collectionSecret, masterSecret);
  return aesGcmDecrypt(key, { iv, ciphertext });
}

export async function decryptAttachmentFilename(
  envelope: NoteEnvelope,
  dek: Uint8Array,
  collectionSecret: Uint8Array,
  masterSecret: Uint8Array,
  iv: string,
  ciphertext: string,
): Promise<string> {
  const key = await attachmentKey(envelope, dek, collectionSecret, masterSecret);
  const bytes = await aesGcmDecrypt(key, { iv, ciphertext });
  return new TextDecoder().decode(bytes);
}

export { decodePublicKey, decodeSecretKey, encodePublicKey, encodeSecretKey, generateHybridKeypair, parseWrappedKey };
