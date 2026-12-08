import { describe, expect, it } from "vitest";
import {
  AAD_WRAP_MASTER,
  NORDPASS_COLUMNS,
  aadItem,
  bytesToUtf8,
  decryptEnvelope,
  deriveMasterAndAuthKeys,
  encryptEnvelope,
  exportEncryptedVaultJson,
  exportItemsToPlainCsv,
  fromBase64Url,
  fromHex,
  generateRecoveryKey,
  generateSalt,
  importEncryptedVaultJson,
  normalizeRecoveryKeyInput,
  parseCsvRows,
  parseNordPassCsv,
  parseRecoveryKey,
  rewrapVaultKeyForPasswordChange,
  toBase64Url,
  toHex,
  unwrapVaultKey,
  unwrapVaultKeyWithRecovery,
  utf8ToBytes,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
  type LoginItem,
} from "../src/index.js";

const VAULT_ID = "11111111-1111-4111-8111-111111111111";

function buildNordPassRow(
  overrides: Partial<Record<(typeof NORDPASS_COLUMNS)[number], string>>,
): string {
  return NORDPASS_COLUMNS.map((col) => {
    const val = overrides[col] ?? "";
    return /[",\n\r]/.test(val) ? `"${val.replace(/"/g, '""')}"` : val;
  }).join(",");
}

describe("Gate 2 Adversarial Crypto, Recovery & Import/Export Regression Probes", () => {
  it("rejects 1-bit flips in every nonce, ciphertext/tag, and recoverySalt byte", async () => {
    const vaultKey = fromHex("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    const aad = aadItem(VAULT_ID, "22222222-2222-4222-8222-222222222222", "login");

    for (const alg of ["xchacha20poly1305", "aes256gcm"] as const) {
      const env = await encryptEnvelope(utf8ToBytes("sensitive-secret"), vaultKey, aad, alg);
      const nonceBytes = fromBase64Url(env.nonce);
      const ctBytes = fromBase64Url(env.ciphertext);

      for (let i = 0; i < nonceBytes.length; i++) {
        const mutated = nonceBytes.slice();
        mutated[i] = (mutated[i] ?? 0) ^ 0x01;
        await expect(
          decryptEnvelope({ ...env, nonce: toBase64Url(mutated) }, vaultKey, aad),
        ).rejects.toThrow();
      }

      for (let i = 0; i < ctBytes.length; i++) {
        const mutated = ctBytes.slice();
        mutated[i] = (mutated[i] ?? 0) ^ 0x01;
        await expect(
          decryptEnvelope({ ...env, ciphertext: toBase64Url(mutated) }, vaultKey, aad),
        ).rejects.toThrow();
      }
    }

    const rec = generateRecoveryKey();
    const wrappedRec = await wrapVaultKeyWithRecovery(vaultKey, rec.bytes);
    const saltBytes = fromBase64Url(wrappedRec.recoverySalt);
    for (let i = 0; i < saltBytes.length; i++) {
      const mutated = saltBytes.slice();
      mutated[i] = (mutated[i] ?? 0) ^ 0x01;
      await expect(
        unwrapVaultKeyWithRecovery(
          { ...wrappedRec, recoverySalt: toBase64Url(mutated) },
          rec.formatted,
        ),
      ).rejects.toThrow();
    }
  });

  it("normalizes mixed-case Crockford recovery keys, rejects non-zero padding bits, and survives 3 password rotations", async () => {
    const vaultKey = fromHex("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    const rec = generateRecoveryKey();
    const wrappedRec = await wrapVaultKeyWithRecovery(vaultKey, rec.bytes);

    const mixed = rec.formatted
      .split("")
      .map((ch, idx) => (idx % 2 === 0 ? ch.toLowerCase() : ch))
      .join("")
      .replaceAll("1", "i")
      .replaceAll("0", "o")
      .replaceAll("-", " - ");

    const unwrappedMixed = await unwrapVaultKeyWithRecovery(wrappedRec, `  ${mixed}\t\n `);
    expect(toHex(unwrappedMixed)).toBe(toHex(vaultKey));

    const withL = rec.formatted.replaceAll("1", "l").replaceAll("0", "O").replaceAll("-", "");
    expect(normalizeRecoveryKeyInput(withL)).toBe(rec.formatted.replaceAll("-", ""));
    expect(toHex(parseRecoveryKey(withL))).toBe(toHex(rec.bytes));

    const raw26 = rec.formatted.replaceAll("-", "");
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    const lastIdx = alphabet.indexOf(raw26[25] ?? "0");
    const badPad = raw26.slice(0, 25) + (alphabet[lastIdx ^ 1] ?? "1");
    expect(() => parseRecoveryKey(badPad)).toThrow();

    let currentSalt = generateSalt();
    let currentPw = "Master#Pass1";
    const k1 = await deriveMasterAndAuthKeys(currentPw, currentSalt);
    let currentWrapped = await wrapVaultKey(vaultKey, k1.masterKey);
    for (const nextPw of ["Master#Pass2", "Master#Pass3", "MậtKhẩu#4!"]) {
      const res = await rewrapVaultKeyForPasswordChange({
        currentMasterPassword: currentPw,
        currentSalt,
        currentWrappedVaultKey: currentWrapped,
        newMasterPassword: nextPw,
      });
      currentPw = nextPw;
      currentSalt = res.newSalt;
      currentWrapped = res.newWrappedVaultKey;
    }

    const latestKeys = await deriveMasterAndAuthKeys(currentPw, currentSalt);
    expect(toHex(await unwrapVaultKey(currentWrapped, latestKeys.masterKey))).toBe(toHex(vaultKey));
    expect(toHex(await unwrapVaultKeyWithRecovery(wrappedRec, rec.formatted))).toBe(
      toHex(vaultKey),
    );

    const backing = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
    zeroize(backing.subarray(1, 5));
    expect(toHex(backing)).toBe("aa00000000ff");
  });

  it("handles NordPass CRLF/BOM, empty passwords, nested duplicate folder names, and CSV formula injection", async () => {
    const csvLf = [
      NORDPASS_COLUMNS.join(","),
      buildNordPassRow({ type: "folder", name: "Work/Archive" }),
      buildNordPassRow({ type: "folder", name: "Personal/Archive" }),
      buildNordPassRow({
        type: "password",
        name: "EmptyPw",
        username: "u1",
        password: "",
        folder: "Work/Archive",
        custom_fields: "[{bad-json",
      }),
    ].join("\n");
    const csvCrlf = `\uFEFF${csvLf.replace(/\n/g, "\r\n")}\r\n`;

    const resLf = parseNordPassCsv(csvLf, { vaultId: VAULT_ID });
    const resCrlf = parseNordPassCsv(csvCrlf, { vaultId: VAULT_ID });
    expect(resCrlf.items).toHaveLength(resLf.items.length);
    expect(resCrlf.folders).toHaveLength(resLf.folders.length);
    expect((resCrlf.items[0] as LoginItem).password).toBe("");
    const archives = resLf.folders.filter((f) => f.name === "Archive");
    expect(archives).toHaveLength(2);
    expect(archives[0]?.parentId).not.toBe(archives[1]?.parentId);

    const enc = await exportEncryptedVaultJson(
      { items: resLf.items, folders: resLf.folders, tags: [] },
      "ExportPass!123",
    );
    await expect(importEncryptedVaultJson(enc, "WrongPass!123")).rejects.toThrow();
    await expect(
      importEncryptedVaultJson({ ...enc, kdf: { ...enc.kdf, memoryKiB: 1024 } }, "ExportPass!123"),
    ).rejects.toThrow();

    const now = "2026-12-07T15:00:00.000Z";
    const csvOut = exportItemsToPlainCsv([
      {
        id: "77777777-7777-4777-8777-777777777702",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "login",
        name: "\r=CMD()",
        username: "=CMD()",
        password: "-1",
        urls: ["@SUM(A1:A2)"],
        favorite: false,
        note: "\t=HYPERLINK()",
        customFields: [],
        createdAt: now,
        updatedAt: now,
      },
    ]);
    const rows = parseCsvRows(csvOut);
    expect(rows[1]?.[1]).toBe("'\r=CMD()");
    expect(rows[1]?.[3]).toBe("'=CMD()");
    expect(rows[1]?.[4]).toBe("'-1");
    expect(rows[1]?.[5]).toBe("'@SUM(A1:A2)");
    expect(rows[1]?.[7]).toBe("'\t=HYPERLINK()");
  });

  it("deduplicates NordPass NFC standalone folders against NFD item folder references", () => {
    const nfcFolder = "Ngân Hàng";
    const nfdFolder = nfcFolder.normalize("NFD");
    const csv = [
      NORDPASS_COLUMNS.join(","),
      buildNordPassRow({ type: "folder", name: nfcFolder }),
      buildNordPassRow({
        type: "password",
        name: "Vietnamese NFD Folder Item",
        username: "an",
        password: "pw",
        folder: nfdFolder,
      }),
    ].join("\n");

    const parsed = parseNordPassCsv(csv, { vaultId: VAULT_ID });
    const bankFolders = parsed.folders.filter((f) => f.name.normalize("NFC") === nfcFolder);
    expect(bankFolders).toHaveLength(1);
    expect(parsed.items[0]?.folderId).toBe(bankFolders[0]?.id);
  });

  it("looks up NordPass columns case-insensitively when header casing passes validation", () => {
    const csv = [
      NORDPASS_COLUMNS.map((c) => c.toUpperCase()).join(","),
      buildNordPassRow({
        type: "password",
        name: "UpperHeaderItem",
        username: "alice",
        password: "secret",
      }),
    ].join("\n");

    const parsed = parseNordPassCsv(csv, { vaultId: VAULT_ID });
    expect((parsed.items[0] as LoginItem).name).toBe("UpperHeaderItem");
    expect((parsed.items[0] as LoginItem).username).toBe("alice");
  });

  it("maintains exact Argon2id + HKDF + XChaCha20-Poly1305 + AES-256-GCM cross-language parity with Rust crypto.rs", async () => {
    const salt = fromHex("00112233445566778899aabbccddeeff");
    const keys = await deriveMasterAndAuthKeys("Mật khẩu Bảo mật 🔐 #2026", salt);
    expect(toHex(keys.masterKey)).toBe(
      "b1d82319974de2b8e147f72d9ffa8b18eed64911d4248c441351cdd1c7996102",
    );
    expect(toHex(keys.authKey)).toBe(
      "becb37624f4e9214e0baf590a538faa5fd877e0fdee17d322d1de22227b2dd8c",
    );

    const vaultKey = fromHex("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    const quickKey = fromHex("fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210");
    const itemAad = aadItem(VAULT_ID, "22222222-2222-4222-8222-222222222222", "login");
    const expectedPt =
      '{"name":"Tài khoản Ngân hàng Việt Nam","username":"nguyen.van.an@example.vn","password":"S3cr3t!Password#2026"}';

    const decX = await decryptEnvelope(
      {
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "3DoHawZXNfy9yahRr3nqipL0-m828tv4",
        ciphertext:
          "Wb9f1dqigMTT0QPzv43-Ru0kNNRQjuONHxBdbw87az8PRnEmfGVn3X3-dOuhbbypbpLm9-m7cNBNZxRZn6YUhwz_Ay-6x32NgTrFclxskUfVYNXEwd-oLBVwg69h9wZ-5sBMh-CAdSd8Ks5kwjt38Ne49lfwwXotQXR63_HUpWvnacss1u4",
      },
      vaultKey,
      itemAad,
    );
    expect(bytesToUtf8(decX)).toBe(expectedPt);

    const decAes = await decryptEnvelope(
      {
        v: 1,
        alg: "aes256gcm",
        nonce: "AuVlSp8vQ8Os02xP",
        ciphertext:
          "hSmK4balS-qjTtdM-57kYqehPJg6zUvMns-ow5awj7BV93fRzFATKz4iJMxsrWYn1rL8FF20ooP2pWkaOcKjWNUX0M_MhpanOeNNVzzhg_9UBs3YE7YUtFeMra4IKZTxa2WmZILKf5oF2km1kXOjstjiePb1VcqAMca9gf4CXk729yD1KNU",
      },
      vaultKey,
      itemAad,
    );
    expect(bytesToUtf8(decAes)).toBe(expectedPt);

    const decQuick = await decryptEnvelope(
      {
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "of8CIRnGIAQ7Wc4CstdhZ-LakCSI_Tiq",
        ciphertext: "QnEja4Rur_SkRhyWKPEt__Mc0Cvu5LZnLoYWIclbgZoZEicAm1gJQkaFoFHKvP3h",
      },
      quickKey,
      "vaultkey:quick-unlock:v1",
    );
    expect(toHex(decQuick)).toBe(toHex(vaultKey));

    const wrapped = await wrapVaultKey(vaultKey, keys.masterKey);
    expect(toHex(await decryptEnvelope(wrapped, keys.masterKey, AAD_WRAP_MASTER))).toBe(
      toHex(vaultKey),
    );
  });
});
