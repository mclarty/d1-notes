import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  concatBytes,
  fromUtf8,
  randomBytes,
  toArrayBuffer,
  utf8,
} from "./bytes";

export const MLKEM768_PUBLIC_KEY_BYTES = 1184;
export const MLKEM768_SECRET_KEY_BYTES = 2400;
export const MLKEM768_CIPHERTEXT_BYTES = 1088;
export const X25519_KEY_BYTES = 32;
export const HYBRID_PUBLIC_KEY_BYTES = MLKEM768_PUBLIC_KEY_BYTES + X25519_KEY_BYTES;
export const HYBRID_SECRET_KEY_BYTES = MLKEM768_SECRET_KEY_BYTES + X25519_KEY_BYTES;
export const DEK_BYTES = 32;
export const AES_GCM_IV_BYTES = 12;
export const HYBRID_INFO = utf8("d1-notes-hybrid-mlkem768-x25519-v1");
export const PBKDF2_ITERATIONS = 600_000;

export interface HybridKeypair {
  publicKey: Uint8Array<ArrayBuffer>;
  secretKey: Uint8Array<ArrayBuffer>;
}

export interface WrappedKey {
  v: 1;
  kemCiphertext: string;
  x25519EphemeralPublic: string;
  iv: string;
  ciphertext: string;
}

export interface AesGcmBlob {
  iv: string;
  ciphertext: string;
}

export interface PassphraseWrap {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function splitPublic(publicKey: Uint8Array): { kem: Uint8Array; x: Uint8Array } {
  if (publicKey.length !== HYBRID_PUBLIC_KEY_BYTES) {
    throw new Error("Invalid hybrid public key length");
  }
  return {
    kem: publicKey.slice(0, MLKEM768_PUBLIC_KEY_BYTES),
    x: publicKey.slice(MLKEM768_PUBLIC_KEY_BYTES),
  };
}

function splitSecret(secretKey: Uint8Array): { kem: Uint8Array; x: Uint8Array } {
  if (secretKey.length !== HYBRID_SECRET_KEY_BYTES) {
    throw new Error("Invalid hybrid secret key length");
  }
  return {
    kem: secretKey.slice(0, MLKEM768_SECRET_KEY_BYTES),
    x: secretKey.slice(MLKEM768_SECRET_KEY_BYTES),
  };
}

export function generateHybridKeypair(): HybridKeypair {
  const kem = ml_kem768.keygen();
  const classic = x25519.keygen();
  return {
    publicKey: concatBytes(kem.publicKey, classic.publicKey),
    secretKey: concatBytes(kem.secretKey, classic.secretKey),
  };
}

export function generateDek(): Uint8Array {
  return randomBytes(DEK_BYTES);
}

async function importAesKey(raw: Uint8Array, usage: Array<"encrypt" | "decrypt">): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", toArrayBuffer(raw), "AES-GCM", false, usage);
}

export interface AesGcmAlgorithm {
  name: "AES-GCM";
  iv: ArrayBuffer;
  additionalData?: ArrayBuffer;
}

/**
 * Build AES-GCM algorithm params for SubtleCrypto.
 * Chrome/WebKit reject `{ additionalData: undefined }` because WebIDL treats a present
 * key as required to be a BufferSource. Omit the field entirely when no AAD is used.
 */
export function aesGcmAlgorithm(iv: Uint8Array, additionalData?: Uint8Array): AesGcmAlgorithm {
  const params: AesGcmAlgorithm = { name: "AES-GCM", iv: toArrayBuffer(iv) };
  if (additionalData !== undefined) {
    params.additionalData = toArrayBuffer(additionalData);
  }
  return params;
}

export async function aesGcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Promise<AesGcmBlob> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cryptoKey = await importAesKey(key, ["encrypt"]);
  const ciphertext = await crypto.subtle.encrypt(aesGcmAlgorithm(iv, aad), cryptoKey, toArrayBuffer(plaintext));
  return { iv: bytesToBase64Url(iv), ciphertext: bytesToBase64Url(new Uint8Array(ciphertext)) };
}

export async function aesGcmDecrypt(key: Uint8Array, blob: AesGcmBlob, aad?: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await importAesKey(key, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    aesGcmAlgorithm(base64UrlToBytes(blob.iv), aad),
    cryptoKey,
    toArrayBuffer(base64UrlToBytes(blob.ciphertext)),
  );
  return new Uint8Array(plaintext);
}

function deriveHybridWrapKey(
  mlkemShared: Uint8Array,
  x25519Shared: Uint8Array,
  kemCiphertext: Uint8Array,
  ephemeralPublic: Uint8Array,
): Uint8Array {
  const ikm = concatBytes(mlkemShared, x25519Shared);
  const salt = concatBytes(kemCiphertext, ephemeralPublic);
  return hkdf(sha256, ikm, salt, HYBRID_INFO, 32);
}

/** Wrap a symmetric key to a hybrid ML-KEM-768 + X25519 public key. */
export async function wrapKeyToPublic(recipientPublic: Uint8Array, dek: Uint8Array): Promise<WrappedKey> {
  const { kem, x } = splitPublic(recipientPublic);
  const encapsulated = ml_kem768.encapsulate(kem);
  const ephemeral = x25519.keygen();
  const xShared = x25519.getSharedSecret(ephemeral.secretKey, x);
  const wrapKey = deriveHybridWrapKey(encapsulated.sharedSecret, xShared, encapsulated.cipherText, ephemeral.publicKey);
  const blob = await aesGcmEncrypt(wrapKey, dek);
  return {
    v: 1,
    kemCiphertext: bytesToBase64Url(encapsulated.cipherText),
    x25519EphemeralPublic: bytesToBase64Url(ephemeral.publicKey),
    iv: blob.iv,
    ciphertext: blob.ciphertext,
  };
}

export async function unwrapKeyWithSecret(recipientSecret: Uint8Array, wrapped: WrappedKey): Promise<Uint8Array> {
  const { kem, x } = splitSecret(recipientSecret);
  const kemCiphertext = base64UrlToBytes(wrapped.kemCiphertext);
  const ephemeralPublic = base64UrlToBytes(wrapped.x25519EphemeralPublic);
  const mlkemShared = ml_kem768.decapsulate(kemCiphertext, kem);
  const xShared = x25519.getSharedSecret(x, ephemeralPublic);
  const wrapKey = deriveHybridWrapKey(mlkemShared, xShared, kemCiphertext, ephemeralPublic);
  return aesGcmDecrypt(wrapKey, { iv: wrapped.iv, ciphertext: wrapped.ciphertext });
}

export async function encryptJson(key: Uint8Array, value: unknown): Promise<AesGcmBlob> {
  return aesGcmEncrypt(key, utf8(JSON.stringify(value)));
}

export async function decryptJson<T>(key: Uint8Array, blob: AesGcmBlob): Promise<T> {
  const plaintext = await aesGcmDecrypt(key, blob);
  return JSON.parse(fromUtf8(plaintext)) as T;
}

export async function wrapPrivateKeyWithPassphrase(
  secretKey: Uint8Array,
  passphrase: string,
): Promise<PassphraseWrap> {
  const salt = randomBytes(16);
  const key = await derivePassphraseKey(passphrase, salt, PBKDF2_ITERATIONS);
  const blob = await aesGcmEncrypt(key, secretKey);
  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64Url(salt),
    iv: blob.iv,
    ciphertext: blob.ciphertext,
  };
}

export async function unwrapPrivateKeyWithPassphrase(
  wrapped: PassphraseWrap,
  passphrase: string,
): Promise<Uint8Array> {
  const key = await derivePassphraseKey(passphrase, base64UrlToBytes(wrapped.salt), wrapped.iterations);
  return aesGcmDecrypt(key, { iv: wrapped.iv, ciphertext: wrapped.ciphertext });
}

async function derivePassphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", toArrayBuffer(utf8(passphrase)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(salt), iterations },
    base,
    256,
  );
  return new Uint8Array(bits);
}

export async function wrapPrivateKeyWithPrf(secretKey: Uint8Array, prfOutput: Uint8Array, salt: Uint8Array): Promise<AesGcmBlob> {
  const key = hkdf(sha256, prfOutput, salt, utf8("d1-notes-webauthn-prf-v1"), 32);
  return aesGcmEncrypt(key, secretKey);
}

export async function unwrapPrivateKeyWithPrf(
  wrapped: AesGcmBlob,
  prfOutput: Uint8Array,
  salt: Uint8Array,
): Promise<Uint8Array> {
  const key = hkdf(sha256, prfOutput, salt, utf8("d1-notes-webauthn-prf-v1"), 32);
  return aesGcmDecrypt(key, wrapped);
}

export function encodePublicKey(publicKey: Uint8Array): string {
  return bytesToBase64Url(publicKey);
}

export function decodePublicKey(value: string): Uint8Array {
  return base64UrlToBytes(value);
}

export function encodeSecretKey(secretKey: Uint8Array): string {
  return bytesToBase64Url(secretKey);
}

export function decodeSecretKey(value: string): Uint8Array {
  return base64UrlToBytes(value);
}

export function serializeWrappedKey(wrapped: WrappedKey): string {
  return JSON.stringify(wrapped);
}

export function parseWrappedKey(value: string): WrappedKey {
  return JSON.parse(value) as WrappedKey;
}
