import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aesGcmAlgorithm,
  aesGcmDecrypt,
  type AesGcmAlgorithm,
  aesGcmEncrypt,
  decryptJson,
  encryptJson,
  generateDek,
  generateHybridKeypair,
  unwrapKeyWithSecret,
  unwrapPrivateKeyWithPassphrase,
  wrapKeyToPublic,
  wrapPrivateKeyWithPassphrase,
  HYBRID_PUBLIC_KEY_BYTES,
  HYBRID_SECRET_KEY_BYTES,
} from "../../src/shared/crypto";
import { utf8 } from "../../src/shared/bytes";

function isBufferSource(value: unknown): boolean {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hybrid ML-KEM-768 + X25519 + AES-256-GCM", () => {
  it("round-trips a DEK wrap and note payload", async () => {
    const master = generateHybridKeypair();
    expect(master.publicKey.length).toBe(HYBRID_PUBLIC_KEY_BYTES);
    expect(master.secretKey.length).toBe(HYBRID_SECRET_KEY_BYTES);

    const dek = generateDek();
    const wrapped = await wrapKeyToPublic(master.publicKey, dek);
    const unwrapped = await unwrapKeyWithSecret(master.secretKey, wrapped);
    expect([...unwrapped]).toEqual([...dek]);

    const blob = await encryptJson(dek, { title: "Receipt", markdown: "Paid $12", tags: ["receipt"] });
    const payload = await decryptJson<{ title: string }>(dek, blob);
    expect(payload.title).toBe("Receipt");
  });

  it("fails to unwrap with a different secret key", async () => {
    const alice = generateHybridKeypair();
    const bob = generateHybridKeypair();
    const wrapped = await wrapKeyToPublic(alice.publicKey, generateDek());
    await expect(unwrapKeyWithSecret(bob.secretKey, wrapped)).rejects.toThrow();
  });

  it("round-trips AES-256-GCM bytes", async () => {
    const key = generateDek();
    const blob = await aesGcmEncrypt(key, utf8("attachment-bytes"));
    const plain = await aesGcmDecrypt(key, blob);
    expect(new TextDecoder().decode(plain)).toBe("attachment-bytes");
  });

  it("omits additionalData from AES-GCM params when AAD is unset", async () => {
    const iv = utf8("123456789012");
    const withoutAad = aesGcmAlgorithm(iv);
    expect(withoutAad).toEqual({ name: "AES-GCM", iv: expect.any(ArrayBuffer) });
    expect("additionalData" in withoutAad).toBe(false);
    expect(isBufferSource(withoutAad.iv)).toBe(true);

    const aad = utf8("vault-aad");
    const withAad = aesGcmAlgorithm(iv, aad);
    expect("additionalData" in withAad).toBe(true);
    expect(isBufferSource(withAad.additionalData)).toBe(true);
    expect(isBufferSource(withAad.iv)).toBe(true);
  });

  it("encrypts and decrypts AES-GCM without additionalData using browser-safe params", async () => {
    const encryptSpy = vi.spyOn(crypto.subtle, "encrypt");
    const decryptSpy = vi.spyOn(crypto.subtle, "decrypt");
    const key = generateDek();
    const blob = await aesGcmEncrypt(key, utf8("no-aad"));
    const plain = await aesGcmDecrypt(key, blob);
    expect(new TextDecoder().decode(plain)).toBe("no-aad");

    const encryptParams = encryptSpy.mock.calls[0]![0] as AesGcmAlgorithm;
    const decryptParams = decryptSpy.mock.calls[0]![0] as AesGcmAlgorithm;
    expect("additionalData" in encryptParams).toBe(false);
    expect("additionalData" in decryptParams).toBe(false);
    expect(isBufferSource(encryptParams.iv)).toBe(true);
    expect(isBufferSource(decryptParams.iv)).toBe(true);
    expect(isBufferSource(encryptSpy.mock.calls[0]![2])).toBe(true);
    expect(isBufferSource(decryptSpy.mock.calls[0]![2])).toBe(true);
  });

  it("encrypts and decrypts AES-GCM with additionalData as a BufferSource", async () => {
    const encryptSpy = vi.spyOn(crypto.subtle, "encrypt");
    const decryptSpy = vi.spyOn(crypto.subtle, "decrypt");
    const key = generateDek();
    const aad = utf8("d1-notes-aad");
    const blob = await aesGcmEncrypt(key, utf8("with-aad"), aad);
    const plain = await aesGcmDecrypt(key, blob, aad);
    expect(new TextDecoder().decode(plain)).toBe("with-aad");
    await expect(aesGcmDecrypt(key, blob)).rejects.toThrow();
    await expect(aesGcmDecrypt(key, blob, utf8("wrong-aad"))).rejects.toThrow();

    const encryptParams = encryptSpy.mock.calls[0]![0] as AesGcmAlgorithm;
    const decryptParams = decryptSpy.mock.calls[0]![0] as AesGcmAlgorithm;
    expect("additionalData" in encryptParams).toBe(true);
    expect("additionalData" in decryptParams).toBe(true);
    expect(isBufferSource(encryptParams.additionalData)).toBe(true);
    expect(isBufferSource(decryptParams.additionalData)).toBe(true);
    expect(isBufferSource(encryptParams.iv)).toBe(true);
    expect(isBufferSource(decryptParams.iv)).toBe(true);
  });

  it("wraps the recovery passphrase without sending additionalData: undefined", async () => {
    const encryptSpy = vi.spyOn(crypto.subtle, "encrypt");
    const master = generateHybridKeypair();
    await wrapPrivateKeyWithPassphrase(master.secretKey, "correct horse battery staple");
    expect(encryptSpy.mock.calls.length).toBeGreaterThan(0);
    for (const call of encryptSpy.mock.calls) {
      const params = call[0] as AesGcmAlgorithm;
      expect("additionalData" in params).toBe(false);
      expect(isBufferSource(params.iv)).toBe(true);
      expect(isBufferSource(call[2])).toBe(true);
    }
  });

  it("wraps and unwraps the master private key with a recovery passphrase", async () => {
    const master = generateHybridKeypair();
    const wrapped = await wrapPrivateKeyWithPassphrase(master.secretKey, "correct horse battery staple");
    const recovered = await unwrapPrivateKeyWithPassphrase(wrapped, "correct horse battery staple");
    expect([...recovered]).toEqual([...master.secretKey]);
    await expect(unwrapPrivateKeyWithPassphrase(wrapped, "wrong passphrase")).rejects.toThrow();
  });
});
