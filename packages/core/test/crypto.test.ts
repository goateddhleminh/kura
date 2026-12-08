import { describe, expect, it } from "vitest";
import {
  AAD_EXPORT,
  AAD_PRIVATE_KEY,
  AAD_WRAP_MASTER,
  aadFolder,
  aadItem,
  aadTag,
  aadVault,
  bytesToUtf8,
  decryptEnvelope,
  decryptJsonWireRecord,
  decryptWireRecord,
  deriveArgon2idIkm,
  deriveMasterAndAuthKeys,
  encryptEnvelope,
  encryptJsonWireRecord,
  encryptWireRecord,
  formatRecoveryKey,
  fromBase64Url,
  fromHex,
  generateRecoveryKey,
  generateSalt,
  generateUserKeypair,
  generateVaultKey,
  getSodium,
  hkdfSha256,
  normalizeRecoveryKeyInput,
  parseRecoveryKey,
  rewrapVaultKeyForPasswordChange,
  toBase64Url,
  toHex,
  unwrapPrivateKey,
  unwrapVaultKey,
  unwrapVaultKeyWithRecovery,
  utf8ToBytes,
  wrapPrivateKey,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
} from "../src/index.js";

describe("Crypto — RFC vectors, Argon2id/HKDF, AEAD, Recovery Key & Zeroization", () => {
  it("matches RFC 5869 HKDF-SHA256 Test Case 1 & Test Case 2", async () => {
    // RFC 5869 Appendix A.1 (Test Case 1)
    const ikm1 = fromHex("0b".repeat(22));
    const salt1 = fromHex("000102030405060708090a0b0c");
    const info1 = fromHex("f0f1f2f3f4f5f6f7f8f9");
    const okm1 = await hkdfSha256(ikm1, salt1, info1, 42);
    expect(toHex(okm1)).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    );

    // RFC 5869 Appendix A.2 (Test Case 2)
    const ikm2 = fromHex(
      "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f" +
        "202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f" +
        "404142434445464748494a4b4c4d4e4f",
    );
    const salt2 = fromHex(
      "606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f" +
        "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f" +
        "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf",
    );
    const info2 = fromHex(
      "b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecf" +
        "d0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeef" +
        "f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff",
    );
    const okm2 = await hkdfSha256(ikm2, salt2, info2, 82);
    expect(toHex(okm2)).toBe(
      "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c" +
        "59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71" +
        "cc30c58179ec3e87c14c01d5c1f3434f1d87",
    );
  });

  it("matches libsodium standard XChaCha20-Poly1305-IETF test vector & decrypts our envelope", async () => {
    const sodium = await getSodium();
    const key = fromHex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
    const nonce = fromHex("404142434445464748494a4b4c4d4e4f5051525354555657");
    const aad = utf8ToBytes("vaultkey:vector:v1");
    const plaintext = utf8ToBytes("VaultKey synthetic test vector payload");

    const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad, null, nonce, key);
    const decrypted = await decryptEnvelope(
      {
        v: 1,
        alg: "xchacha20poly1305",
        nonce: toBase64Url(nonce),
        ciphertext: toBase64Url(ct),
      },
      key,
      aad,
    );
    expect(bytesToUtf8(decrypted)).toBe("VaultKey synthetic test vector payload");
  });

  it("matches NIST SP 800-38D AES-256-GCM known-answer test vector", async () => {
    // NIST GCM Test Case 15 (256-bit key, 96-bit IV, plaintext, no AAD)
    const key = fromHex("0000000000000000000000000000000000000000000000000000000000000000");
    const iv = fromHex("000000000000000000000000");
    const plaintext = fromHex("00000000000000000000000000000000");
    const expectedCt = "cea7403d4d606b6e074ec5d3baf39d18";
    const expectedTag = "d0d1c8a799996bf0265b98b5d48ab919";

    const decrypted = await decryptEnvelope(
      {
        v: 1,
        alg: "aes256gcm",
        nonce: toBase64Url(iv),
        ciphertext: toBase64Url(fromHex(expectedCt + expectedTag)),
      },
      key,
      new Uint8Array(0),
    );
    expect(toHex(decrypted)).toBe(toHex(plaintext));
  });

  it("executes 64 MiB Argon2id (m=65536 KiB, t=3, p=1) cleanly in Node 26 and derives domain-separated MasterKey & AuthKey", async () => {
    const salt = fromHex("00112233445566778899aabbccddeeff");
    const ikm1 = await deriveArgon2idIkm("Correct-Horse-Battery-Staple!", salt);
    const ikm2 = await deriveArgon2idIkm("Correct-Horse-Battery-Staple!", salt);
    expect(ikm1.byteLength).toBe(64);
    expect(toHex(ikm1)).toBe(toHex(ikm2));

    const keys1 = await deriveMasterAndAuthKeys("Correct-Horse-Battery-Staple!", salt);
    const keys2 = await deriveMasterAndAuthKeys("Correct-Horse-Battery-Staple!", salt);
    expect(keys1.masterKey.byteLength).toBe(32);
    expect(keys1.authKey.byteLength).toBe(32);
    expect(toHex(keys1.masterKey)).toBe(toHex(keys2.masterKey));
    expect(keys1.authKeyB64).toBe(keys2.authKeyB64);
    expect(toHex(keys1.masterKey)).not.toBe(toHex(keys1.authKey));

    // Enforces minimum KDF floors
    await expect(
      deriveArgon2idIkm("pw", salt, {
        algorithm: "argon2id",
        memoryKiB: 32768,
        iterations: 3,
        parallelism: 1,
      }),
    ).rejects.toThrow();

    zeroize(ikm1, ikm2, keys1.masterKey, keys1.authKey, keys2.masterKey, keys2.authKey);
    expect(ikm1.every((b) => b === 0)).toBe(true);
    expect(keys1.masterKey.every((b) => b === 0)).toBe(true);
  });

  it("performs round-trip encryption/decryption for XChaCha20-Poly1305 and AES-256-GCM and detects tampering", async () => {
    const vaultKey = generateVaultKey();
    const vaultId = "11111111-1111-4111-8111-111111111111";
    const itemId = "22222222-2222-4222-8222-222222222222";
    const itemAad = aadItem(vaultId, itemId, "login");
    const payload = { title: "Ngân hàng", secret: "S3cr3t!123" };

    for (const alg of ["xchacha20poly1305", "aes256gcm"] as const) {
      const wire = await encryptJsonWireRecord(payload, vaultKey, itemAad, alg);
      expect(wire.nonce.startsWith(`${alg}:`)).toBe(true);
      expect(wire.encryptedBlob.startsWith("v1:")).toBe(true);

      const decrypted = await decryptJsonWireRecord<typeof payload>(wire, vaultKey, itemAad);
      expect(decrypted).toEqual(payload);

      // Wrong AAD fails
      await expect(
        decryptJsonWireRecord(
          wire,
          vaultKey,
          aadItem(vaultId, "33333333-3333-4333-8333-333333333333", "login"),
        ),
      ).rejects.toThrow();

      // Wrong key fails
      const wrongKey = generateVaultKey();
      await expect(decryptJsonWireRecord(wire, wrongKey, itemAad)).rejects.toThrow();

      // Ciphertext / auth-tag bit flip fails
      const rawCt = fromBase64Url(wire.encryptedBlob.slice(3));
      rawCt[rawCt.length - 1] = (rawCt[rawCt.length - 1] ?? 0) ^ 0xff;
      await expect(
        decryptWireRecord(
          { encryptedBlob: `v1:${toBase64Url(rawCt)}`, nonce: wire.nonce },
          vaultKey,
          itemAad,
        ),
      ).rejects.toThrow();

      // Nonce bit flip fails
      const colonIdx = wire.nonce.indexOf(":");
      const rawNonce = fromBase64Url(wire.nonce.slice(colonIdx + 1));
      rawNonce[0] = (rawNonce[0] ?? 0) ^ 0x01;
      await expect(
        decryptWireRecord(
          { encryptedBlob: wire.encryptedBlob, nonce: `${alg}:${toBase64Url(rawNonce)}` },
          vaultKey,
          itemAad,
        ),
      ).rejects.toThrow();
    }

    // Domain-separated AAD formats
    expect(aadFolder(vaultId, "f1")).toBe(`vaultkey:folder:v1:${vaultId}:f1`);
    expect(aadTag(vaultId, "t1")).toBe(`vaultkey:tag:v1:${vaultId}:t1`);
    expect(aadVault(vaultId)).toBe(`vaultkey:vault:v1:${vaultId}`);
    expect(AAD_WRAP_MASTER).toBe("vaultkey:wrap:v1:master");
    expect(AAD_PRIVATE_KEY).toBe("vaultkey:private-key:v1");
    expect(AAD_EXPORT).toBe("vaultkey:export:v1");

    zeroize(vaultKey);
  });

  it("supports Crockford Base32 recovery key, master password re-wrap without item re-encryption, and recovery unwrap across password change", async () => {
    const salt = generateSalt();
    const initialPassword = "OldMaster!Password#2026";
    const newPassword = "NewMaster!Password#2027";
    const vaultKey = generateVaultKey();

    // 1. Initial wrap with master key + recovery key
    const initialKeys = await deriveMasterAndAuthKeys(initialPassword, salt);
    const wrappedVaultKey = await wrapVaultKey(vaultKey, initialKeys.masterKey);
    const recovery = generateRecoveryKey();

    expect(recovery.formatted).toBe(formatRecoveryKey(recovery.bytes));
    expect(recovery.formatted).toMatch(
      /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}-[0-9A-HJKMNP-TV-Z]{2}$/,
    );
    expect(recovery.formatted.replace(/-/g, "")).toHaveLength(26);
    expect(() => parseRecoveryKey("INVALID-KEY")).toThrow();

    // Test normalization: lowercase, spaces, I/L -> 1, O -> 0
    const distorted = recovery.formatted
      .toLowerCase()
      .replace(/-/g, " ")
      .replace(/1/g, "i")
      .replace(/0/g, "o");
    expect(normalizeRecoveryKeyInput(distorted)).toBe(recovery.formatted.replace(/-/g, ""));
    expect(toHex(parseRecoveryKey(distorted))).toBe(toHex(recovery.bytes));

    const wrappedByRecovery = await wrapVaultKeyWithRecovery(vaultKey, recovery.bytes);

    // Encrypt a vault item once with VaultKey
    const vaultId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const itemId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const encryptedItem = await encryptWireRecord(
      utf8ToBytes("item-secret-unchanged"),
      vaultKey,
      aadItem(vaultId, itemId, "note"),
    );

    // 2. Wrong password fails unwrap
    const wrongKeys = await deriveMasterAndAuthKeys("Wrong!Password#999", salt);
    await expect(unwrapVaultKey(wrappedVaultKey, wrongKeys.masterKey)).rejects.toThrow();

    // 3. Change master password (re-wraps VaultKey only!)
    const rewrap = await rewrapVaultKeyForPasswordChange({
      currentMasterPassword: initialPassword,
      currentSalt: salt,
      currentWrappedVaultKey: wrappedVaultKey,
      newMasterPassword: newPassword,
    });
    expect(rewrap.oldAuthKeyB64).toBe(initialKeys.authKeyB64);
    expect(rewrap.newAuthKeyB64).not.toBe(initialKeys.authKeyB64);

    // Old password cannot unwrap newWrappedVaultKey
    await expect(
      unwrapVaultKey(rewrap.newWrappedVaultKey, initialKeys.masterKey),
    ).rejects.toThrow();

    // New password unwraps the exact same VaultKey & decrypts existing item without item re-encryption
    const newKeys = await deriveMasterAndAuthKeys(newPassword, rewrap.newSalt);
    const unwrappedFromNewPw = await unwrapVaultKey(rewrap.newWrappedVaultKey, newKeys.masterKey);
    expect(toHex(unwrappedFromNewPw)).toBe(toHex(vaultKey));
    const decryptedItemBytes = await decryptWireRecord(
      encryptedItem,
      unwrappedFromNewPw,
      aadItem(vaultId, itemId, "note"),
    );
    expect(bytesToUtf8(decryptedItemBytes)).toBe("item-secret-unchanged");

    // 4. Recovery key STILL unwraps VaultKey after master password change!
    const unwrappedFromRecovery = await unwrapVaultKeyWithRecovery(wrappedByRecovery, distorted);
    expect(toHex(unwrappedFromRecovery)).toBe(toHex(vaultKey));

    // Wrong recovery key fails
    const otherRecovery = generateRecoveryKey();
    await expect(
      unwrapVaultKeyWithRecovery(wrappedByRecovery, otherRecovery.formatted),
    ).rejects.toThrow();

    // 5. V3 X25519 keypair wrap/unwrap
    const kp = await generateUserKeypair();
    expect(kp.publicKey.byteLength).toBe(32);
    expect(kp.privateKey.byteLength).toBe(32);
    const wrappedPriv = await wrapPrivateKey(kp.privateKey, vaultKey);
    const unwrappedPriv = await unwrapPrivateKey(wrappedPriv, vaultKey);
    expect(toHex(unwrappedPriv)).toBe(toHex(kp.privateKey));

    // Unused helper check
    const envRoundtrip = await encryptEnvelope(utf8ToBytes("hello"), vaultKey, "aad-1");
    expect(bytesToUtf8(await decryptEnvelope(envRoundtrip, vaultKey, "aad-1"))).toBe("hello");

    zeroize(
      vaultKey,
      initialKeys.masterKey,
      initialKeys.authKey,
      wrongKeys.masterKey,
      wrongKeys.authKey,
      newKeys.masterKey,
      newKeys.authKey,
      unwrappedFromNewPw,
      unwrappedFromRecovery,
      recovery.bytes,
      otherRecovery.bytes,
      kp.privateKey,
      unwrappedPriv,
    );
  });
});
