import { describe, expect, it } from "vitest";
import {
  aesGcmDecrypt,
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

  it("wraps and unwraps the master private key with a recovery passphrase", async () => {
    const master = generateHybridKeypair();
    const wrapped = await wrapPrivateKeyWithPassphrase(master.secretKey, "correct horse battery staple");
    const recovered = await unwrapPrivateKeyWithPassphrase(wrapped, "correct horse battery staple");
    expect([...recovered]).toEqual([...master.secretKey]);
    await expect(unwrapPrivateKeyWithPassphrase(wrapped, "wrong passphrase")).rejects.toThrow();
  });
});
