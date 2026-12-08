import { randomUUID } from "node:crypto";
import { loadConfig } from "../apps/server/src/config.js";
import { disconnectPrisma, getPrisma, nextSyncSeq } from "../apps/server/src/db.js";
import { hashAuthKey } from "../apps/server/src/services/crypto.js";
import {
  DEFAULT_KDF_PARAMS,
  aadFolder,
  aadItem,
  aadTag,
  aadVault,
  deriveMasterAndAuthKeys,
  encryptJsonWireRecord,
  fromBase64Url,
  generateRecoveryKey,
  generateSalt,
  generateUserKeypair,
  generateVaultKey,
  toBase64Url,
  unwrapVaultKey,
  wrapPrivateKey,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
  type EncryptedEnvelope,
  type Folder,
  type Tag,
  type VaultItem,
  type VaultMetadata,
} from "../packages/core/src/index.js";

const DEMO_EMAIL = "demo@vaultkey.local";
const DEFAULT_DEMO_MASTER_PASSWORD = "Synthetic-Demo-Master-Key-2026!";
const DEMO_MASTER_PASSWORD = process.env.SEED_DEMO_PASSWORD || DEFAULT_DEMO_MASTER_PASSWORD;
const UPDATE_EXISTING_PASSWORD = process.env.SEED_UPDATE_PASSWORD === "1";

async function main() {
  const config = loadConfig();
  const prisma = getPrisma(config.databaseUrl);

  try {
    const existing = await prisma.user.findUnique({
      where: { email: DEMO_EMAIL },
      include: { ownedVaults: true, keys: true },
    });

    if (existing) {
      if (UPDATE_EXISTING_PASSWORD && existing.keys) {
        const currentPw = process.env.SEED_CURRENT_PASSWORD || DEFAULT_DEMO_MASTER_PASSWORD;
        const oldSalt = fromBase64Url(existing.keys.salt);
        const oldDerived = await deriveMasterAndAuthKeys(currentPw, oldSalt, {
          algorithm: "argon2id",
          memoryKiB: existing.keys.kdfMemoryKib,
          iterations: existing.keys.kdfIterations,
          parallelism: existing.keys.kdfParallelism,
        });
        const wrappedEnvelope = JSON.parse(existing.keys.wrappedVaultKey) as EncryptedEnvelope;
        const vaultKey = await unwrapVaultKey(wrappedEnvelope, oldDerived.masterKey);
        const newSalt = generateSalt();
        const newDerived = await deriveMasterAndAuthKeys(
          DEMO_MASTER_PASSWORD,
          newSalt,
          DEFAULT_KDF_PARAMS,
        );
        try {
          const newWrappedVaultKey = await wrapVaultKey(vaultKey, newDerived.masterKey);
          const newAuthKeyHash = await hashAuthKey(newDerived.authKeyB64);
          await prisma.$transaction([
            prisma.userKey.update({
              where: { userId: existing.id },
              data: {
                salt: toBase64Url(newSalt),
                wrappedVaultKey: JSON.stringify(newWrappedVaultKey),
                keyVersion: { increment: 1 },
              },
            }),
            prisma.auth.update({
              where: { userId: existing.id },
              data: { authKeyHash: newAuthKeyHash, failedLoginAttempts: 0, lockedUntil: null },
            }),
          ]);
          console.log(
            `[seed] Re-wrapped VaultKey and updated local master password for "${DEMO_EMAIL}" (vault items preserved).`,
          );
        } finally {
          zeroize(
            oldDerived.masterKey,
            oldDerived.authKey,
            vaultKey,
            newDerived.masterKey,
            newDerived.authKey,
          );
        }
        return;
      }

      console.log(
        `[seed] Demo user "${DEMO_EMAIL}" already exists (id=${existing.id}, vaults=${existing.ownedVaults.length}). Skipping cleanly.`,
      );
      return;
    }

    const userId = randomUUID();
    const vaultId = randomUUID();
    const nowIso = new Date().toISOString();

    const salt = generateSalt();
    const derived = await deriveMasterAndAuthKeys(DEMO_MASTER_PASSWORD, salt, DEFAULT_KDF_PARAMS);
    const vaultKey = generateVaultKey();
    const keypair = await generateUserKeypair();
    const recovery = generateRecoveryKey();

    try {
      const wrappedVaultKey = await wrapVaultKey(vaultKey, derived.masterKey);
      const wrappedVaultKeyByRecovery = await wrapVaultKeyWithRecovery(vaultKey, recovery.bytes);
      const wrappedPrivateKey = await wrapPrivateKey(keypair.privateKey, vaultKey);
      const authKeyHash = await hashAuthKey(derived.authKeyB64);

      const vaultMeta: VaultMetadata = {
        id: vaultId,
        type: "personal",
        name: "Personal Vault",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const encryptedVault = await encryptJsonWireRecord(vaultMeta, vaultKey, aadVault(vaultId));

      const workFolderId = randomUUID();
      const financeFolderId = randomUUID();
      const foldersData: Folder[] = [
        {
          id: workFolderId,
          vaultId,
          parentId: null,
          name: "Synthetic Work",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: financeFolderId,
          vaultId,
          parentId: null,
          name: "Tài chính (Synthetic)",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ];

      const criticalTagId = randomUUID();
      const devTagId = randomUUID();
      const tagsData: Tag[] = [
        {
          id: criticalTagId,
          vaultId,
          name: "Synthetic-Critical",
          color: "#10b981",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: devTagId,
          vaultId,
          name: "Local-Dev",
          color: "#06b6d4",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ];

      const itemsData: VaultItem[] = [
        {
          id: randomUUID(),
          vaultId,
          folderId: workFolderId,
          tagIds: [criticalTagId, devTagId],
          type: "login",
          name: "Example Developer Portal",
          favorite: true,
          note: "Synthetic demo login entry with UTF-8/Vietnamese note: Ghi chú thử nghiệm.",
          customFields: [
            { id: randomUUID(), label: "Environment", value: "sandbox", type: "text" },
          ],
          username: "demo.dev@example.invalid",
          password: "Synthetic-Login-Pass-9876!",
          urls: ["https://portal.example.invalid", "http://localhost:5173"],
          totp: "otpauth://totp/VaultKey:demo@example.invalid?secret=JBSWY3DPEHPK3PXP&issuer=Example",
          passwordUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: randomUUID(),
          vaultId,
          folderId: financeFolderId,
          tagIds: [criticalTagId],
          type: "card",
          name: "Synthetic Test Card",
          favorite: false,
          note: "Synthetic non-real card number for UI preview only.",
          customFields: [],
          cardholderName: "NGUYEN VAN DEMO",
          cardNumber: "4111111111111111",
          cvc: "000",
          pin: "0000",
          expiryMonth: "12",
          expiryYear: "2030",
          zipCode: "700000",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: randomUUID(),
          vaultId,
          folderId: null,
          tagIds: [],
          type: "note",
          name: "Synthetic Architecture Note",
          favorite: false,
          note: "",
          customFields: [],
          content: "Zero-knowledge demo note encrypted with XChaCha20-Poly1305.",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: randomUUID(),
          vaultId,
          folderId: null,
          tagIds: [],
          type: "identity",
          name: "Synthetic Demo Identity",
          favorite: false,
          note: "",
          customFields: [],
          fullName: "Tran Thi Mau",
          email: "mau.synthetic@example.invalid",
          phoneNumber: "+84-000-000-000",
          address1: "123 Example Street",
          address2: "Suite 400",
          city: "Ho Chi Minh City",
          state: "HCM",
          zipCode: "700000",
          country: "VN",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: randomUUID(),
          vaultId,
          folderId: workFolderId,
          tagIds: [devTagId],
          type: "wifi",
          name: "Synthetic Lab Wi-Fi",
          favorite: false,
          note: "",
          customFields: [],
          ssid: "VaultKey-Lab-Test",
          password: "Synthetic-Wifi-WPA3-Key",
          securityType: "WPA3",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: randomUUID(),
          vaultId,
          folderId: workFolderId,
          tagIds: [],
          type: "license",
          name: "Synthetic Dev IDE License",
          favorite: false,
          note: "",
          customFields: [],
          softwareName: "Example Studio Pro",
          licenseKey: "SYNTH-0000-1111-2222-3333",
          licensedTo: "Demo Organization",
          email: "licenses@example.invalid",
          version: "2026.1",
          expiresAt: "2028-12-31",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ];

      const encryptedFolders = await Promise.all(
        foldersData.map(async (f) => ({
          row: f,
          wire: await encryptJsonWireRecord(f, vaultKey, aadFolder(vaultId, f.id)),
        })),
      );

      const encryptedTags = await Promise.all(
        tagsData.map(async (t) => ({
          row: t,
          wire: await encryptJsonWireRecord(t, vaultKey, aadTag(vaultId, t.id)),
        })),
      );

      const encryptedItems = await Promise.all(
        itemsData.map(async (it) => ({
          row: it,
          wire: await encryptJsonWireRecord(it, vaultKey, aadItem(vaultId, it.id, it.type)),
        })),
      );

      await prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id: userId,
            email: DEMO_EMAIL,
            locale: "en",
          },
        });

        await tx.userKey.create({
          data: {
            userId,
            kdfAlgorithm: DEFAULT_KDF_PARAMS.algorithm,
            kdfMemoryKib: DEFAULT_KDF_PARAMS.memoryKiB,
            kdfIterations: DEFAULT_KDF_PARAMS.iterations,
            kdfParallelism: DEFAULT_KDF_PARAMS.parallelism,
            salt: toBase64Url(salt),
            wrappedVaultKey: JSON.stringify(wrappedVaultKey),
            wrappedVaultKeyByRecovery: JSON.stringify(wrappedVaultKeyByRecovery),
            publicKey: keypair.publicKeyB64,
            wrappedPrivateKey: JSON.stringify(wrappedPrivateKey),
            keyVersion: 1,
          },
        });

        await tx.auth.create({
          data: {
            userId,
            authKeyHash,
          },
        });

        await tx.vault.create({
          data: {
            id: vaultId,
            ownerId: userId,
            type: "personal",
            encryptedName: encryptedVault.encryptedBlob,
            nonce: encryptedVault.nonce,
          },
        });

        await tx.vaultMember.create({
          data: {
            vaultId,
            userId,
            role: "owner",
            wrappedVaultKey: null,
          },
        });

        for (const f of encryptedFolders) {
          const syncSeq = await nextSyncSeq(tx);
          await tx.folder.create({
            data: {
              id: f.row.id,
              vaultId,
              parentId: f.row.parentId,
              encryptedName: f.wire.encryptedBlob,
              nonce: f.wire.nonce,
              revision: 1,
              syncSeq,
            },
          });
        }

        for (const t of encryptedTags) {
          const syncSeq = await nextSyncSeq(tx);
          await tx.tag.create({
            data: {
              id: t.row.id,
              vaultId,
              encryptedName: t.wire.encryptedBlob,
              nonce: t.wire.nonce,
              revision: 1,
              syncSeq,
            },
          });
        }

        for (const it of encryptedItems) {
          const syncSeq = await nextSyncSeq(tx);
          await tx.item.create({
            data: {
              id: it.row.id,
              vaultId,
              folderId: it.row.folderId,
              type: it.row.type,
              encryptedBlob: it.wire.encryptedBlob,
              nonce: it.wire.nonce,
              revision: 1,
              syncSeq,
            },
          });
        }
      });

      console.log(
        `[seed] Seeded synthetic zero-knowledge demo user "${DEMO_EMAIL}" (vault=${vaultId}, folders=${foldersData.length}, tags=${tagsData.length}, items=${itemsData.length}).`,
      );
      console.log(`[seed] Demo Recovery Key (synthetic): ${recovery.formatted}`);
    } finally {
      zeroize(derived.masterKey, derived.authKey, vaultKey, keypair.privateKey, recovery.bytes);
    }
  } finally {
    await disconnectPrisma();
  }
}

main().catch((err) => {
  console.error("[seed] Failed:", err);
  process.exit(1);
});
