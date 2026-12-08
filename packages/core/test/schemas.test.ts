import { describe, expect, it } from "vitest";
import {
  EncryptedEnvelopeSchema,
  FolderSchema,
  KdfParamsSchema,
  LoginResponseSchema,
  MAX_ITEM_IMAGES,
  RecoveryWrappedEnvelopeSchema,
  SyncResponseSchema,
  TagSchema,
  VaultItemImageSchema,
  VaultItemSchema,
  WireEncryptedRecordSchema,
  aadItem,
  decryptJsonWireRecord,
  encryptJsonWireRecord,
  generateVaultKey,
} from "../src/index.js";

const VAULT_ID = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-07T15:00:00.000Z";

describe("Schemas — Zod validation for items, folders, tags, envelopes, and API DTOs", () => {
  it("validates all 6 VaultItem discriminated union variants", () => {
    const items = [
      {
        id: "22222222-2222-4222-8222-222222222201",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "login",
        name: "GitHub",
        username: "dev",
        password: "secret",
        urls: ["https://github.com"],
        totp: "JBSWY3DPEHPK3PXP",
        favorite: true,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "22222222-2222-4222-8222-222222222202",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "card",
        name: "Test Card",
        cardholderName: "NGUYEN VAN A",
        cardNumber: "4000000000000002",
        cvc: "123",
        pin: "4567",
        expiryMonth: "08",
        expiryYear: "2029",
        zipCode: "700000",
        favorite: false,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "22222222-2222-4222-8222-222222222203",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "note",
        name: "Secure Note",
        content: "Private note body",
        favorite: false,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "22222222-2222-4222-8222-222222222204",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "identity",
        name: "Identity",
        fullName: "Nguyen Van A",
        email: "a@example.vn",
        phoneNumber: "+84900000000",
        address1: "123 Le Loi",
        address2: "",
        city: "Ho Chi Minh",
        state: "HCM",
        zipCode: "700000",
        country: "VN",
        favorite: false,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "22222222-2222-4222-8222-222222222205",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "wifi",
        name: "Office Wi-Fi",
        ssid: "VaultKey-5G",
        password: "wifi-password",
        securityType: "WPA3",
        favorite: false,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "22222222-2222-4222-8222-222222222206",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "license",
        name: "IDE Pro",
        softwareName: "IDE Pro",
        licenseKey: "XXXX-YYYY-ZZZZ",
        licensedTo: "Team",
        email: "ops@example.com",
        version: "2026.1",
        expiresAt: "2027-12-31",
        favorite: false,
        note: "",
        customFields: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    for (const item of items) {
      expect(() => VaultItemSchema.parse(item)).not.toThrow();
    }

    expect(() =>
      FolderSchema.parse({
        id: "33333333-3333-4333-8333-333333333333",
        vaultId: VAULT_ID,
        parentId: null,
        name: "Work",
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ).not.toThrow();

    expect(() =>
      TagSchema.parse({
        id: "44444444-4444-4444-8444-444444444444",
        vaultId: VAULT_ID,
        name: "Critical",
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ).not.toThrow();
  });

  it("enforces KDF minimum parameters and validates envelopes & API DTOs", () => {
    expect(() =>
      KdfParamsSchema.parse({
        algorithm: "argon2id",
        memoryKiB: 65536,
        iterations: 3,
        parallelism: 1,
      }),
    ).not.toThrow();

    expect(() =>
      KdfParamsSchema.parse({
        algorithm: "argon2id",
        memoryKiB: 16384,
        iterations: 3,
        parallelism: 1,
      }),
    ).toThrow();

    expect(() =>
      EncryptedEnvelopeSchema.parse({
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "abcDEF_123-",
        ciphertext: "xyz123_-",
      }),
    ).not.toThrow();

    expect(() =>
      RecoveryWrappedEnvelopeSchema.parse({
        v: 1,
        alg: "xchacha20poly1305",
        nonce: "abcDEF_123-",
        ciphertext: "xyz123_-",
        kdf: "hkdf-sha256",
        recoverySalt: "salt123_-",
      }),
    ).not.toThrow();

    expect(() =>
      WireEncryptedRecordSchema.parse({
        encryptedBlob: "v1:abcDEF_123-",
        nonce: "xchacha20poly1305:nonce_123-",
      }),
    ).not.toThrow();

    expect(() =>
      LoginResponseSchema.parse({
        status: "mfa_required",
        mfaToken: "jwt-token",
        methods: ["totp", "backup_code"],
      }),
    ).not.toThrow();

    expect(() =>
      SyncResponseSchema.parse({
        serverTime: NOW,
        nextCursor: 42,
        hasMore: false,
        vault: {
          id: VAULT_ID,
          type: "personal",
          encryptedName: "v1:abc",
          nonce: "xchacha20poly1305:def",
          role: "owner",
          wrappedVaultKey: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        keys: {
          kdfAlgorithm: "argon2id",
          kdfMemoryKiB: 65536,
          kdfIterations: 3,
          kdfParallelism: 1,
          salt: "salt",
          wrappedVaultKey: "{}",
          wrappedVaultKeyByRecovery: null,
          publicKey: "pub",
          wrappedPrivateKey: "{}",
          keyVersion: 1,
        },
        items: [],
        folders: [],
        tags: [],
        purgedIds: { items: [], folders: [], tags: [] },
      }),
    ).not.toThrow();
  });

  it("validates encrypted account screenshots and rejects unsafe image data URIs", async () => {
    const validPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    const parsed = VaultItemSchema.parse({
      id: "22222222-2222-4222-8222-222222222299",
      vaultId: VAULT_ID,
      folderId: null,
      tagIds: [],
      type: "login",
      name: "Valorant Main Account",
      username: "player_one",
      password: "StrongGamePassword#2026!",
      urls: [],
      favorite: true,
      note: "Radiant skins & battlepass",
      customFields: [],
      images: [
        {
          id: "img-1",
          dataUrl: validPng,
          caption: "Inventory skins & knives",
          width: 1280,
          height: 720,
          addedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images?.[0]?.caption).toBe("Inventory skins & knives");

    // Reject SVG and javascript URIs to prevent XSS inside image data URLs
    expect(() =>
      VaultItemImageSchema.parse({
        id: "bad-svg",
        dataUrl: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
        caption: "XSS attempt",
        addedAt: NOW,
      }),
    ).toThrow();
    expect(() =>
      VaultItemImageSchema.parse({
        id: "bad-js",
        dataUrl: "javascript:alert(1)",
        caption: "XSS attempt",
        addedAt: NOW,
      }),
    ).toThrow();

    // Reject more than MAX_ITEM_IMAGES
    const tooMany = Array.from({ length: MAX_ITEM_IMAGES + 1 }, (_, i) => ({
      id: `img-${i}`,
      dataUrl: validPng,
      caption: "",
      addedAt: NOW,
    }));
    expect(() => VaultItemSchema.parse({ ...parsed, images: tooMany })).toThrow();

    // End-to-end client encryption round-trip: ciphertext must not contain caption or data URI
    const vaultKey = generateVaultKey();
    const aad = aadItem(VAULT_ID, parsed.id, parsed.type);
    const wire = await encryptJsonWireRecord(parsed, vaultKey, aad);
    expect(wire.encryptedBlob).not.toContain("Inventory skins");
    expect(wire.encryptedBlob).not.toContain("data:image/png");

    const decrypted = VaultItemSchema.parse(await decryptJsonWireRecord(wire, vaultKey, aad));
    expect(decrypted.images?.[0]?.dataUrl).toBe(validPng);
    expect(decrypted.images?.[0]?.caption).toBe("Inventory skins & knives");
  });
});
