import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  FolderSchema,
  VaultItemSchema,
  exportEncryptedVaultJson,
  exportItemsToPlainCsv,
  importEncryptedVaultJson,
  parseBitwardenJson,
  parseChromeEdgeCsv,
  parseCsvRows,
  parseFirefoxCsv,
  parseLastPassCsv,
  parseNordPassCsv,
  parseOnePassword1pux,
  parseOnePasswordCsv,
  utf8ToBytes,
  type CardItem,
  type IdentityItem,
  type LoginItem,
  type NoteItem,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "fixtures");
const VAULT_ID = "11111111-1111-4111-8111-111111111111";

function loadFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf8");
}

describe("Import & Export — NordPass 26-col, Browsers, Bitwarden, 1Password, LastPass, Encrypted JSON & CSV", () => {
  it("parses comprehensive 26-column NordPass CSV with UTF-8 BOM, Vietnamese diacritics, folders, custom_fields, totp, and edge cases", () => {
    const rawCsv = `\uFEFF${loadFixture("nordpass-comprehensive.csv")}`;
    const result = parseNordPassCsv(rawCsv, { vaultId: VAULT_ID });

    // Every produced item and folder must satisfy Zod schemas
    for (const folder of result.folders) {
      expect(() => FolderSchema.parse(folder)).not.toThrow();
    }
    for (const item of result.items) {
      expect(() => VaultItemSchema.parse(item)).not.toThrow();
    }

    // Folders: standalone ("Công Việc", "Công Việc/Ngân Hàng", "Personal") + auto-created ("AutoCreatedFolder", "SharedOps")
    const folderNames = result.folders.map((f) => f.name);
    expect(folderNames).toContain("Công Việc");
    expect(folderNames).toContain("Ngân Hàng");
    expect(folderNames).toContain("Personal");
    expect(folderNames).toContain("AutoCreatedFolder");
    expect(folderNames).toContain("SharedOps");

    const parentWork = result.folders.find((f) => f.name === "Công Việc");
    const childBank = result.folders.find((f) => f.name === "Ngân Hàng");
    expect(childBank?.parentId).toBe(parentWork?.id);

    // 13 non-folder item rows
    expect(result.items).toHaveLength(13);

    // 1. Vietnamese bank item with multiline note, escaped quotes, custom_fields (including empty value & hidden), apps, and otpauth totp
    const ebank = result.items.find((i) => i.name === "Tài khoản Ngân hàng Việt Nam") as LoginItem;
    expect(ebank).toBeDefined();
    expect(ebank.type).toBe("login");
    expect(ebank.folderId).toBe(childBank?.id);
    expect(ebank.urls).toEqual([
      "https://ebank.example.vn",
      "https://m.example.vn",
      "https://api.example.vn",
    ]);
    expect(ebank.note).toContain('Dòng 2 với "ngoặc kép"');
    expect(ebank.totp).toBe(
      "otpauth://totp/EBank:nguyen.van.an@example.vn?secret=JBSWY3DPEHPK3PXP&issuer=EBank",
    );
    expect(ebank.customFields).toHaveLength(4);
    expect(ebank.customFields[0]).toMatchObject({
      label: "Mã chi nhánh",
      value: "HCM-01",
      type: "text",
    });
    expect(ebank.customFields[1]).toMatchObject({
      label: "Mã PIN bảo mật",
      value: "987654",
      type: "hidden",
    });
    expect(ebank.customFields[2]).toMatchObject({
      label: "Ghi chú trống",
      value: "",
      type: "text",
    });
    expect(ebank.customFields[3]).toMatchObject({
      label: "Apps",
      value: "com.example.ebank",
      type: "text",
    });

    // 2. Duplicate names & URLs preserved
    const githubItems = result.items.filter((i) => i.name === "GitHub Dev") as LoginItem[];
    expect(githubItems).toHaveLength(2);
    expect(githubItems[0]?.username).toBe("dev-alpha");
    expect(githubItems[1]?.username).toBe("dev-beta");
    expect(githubItems[0]?.id).not.toBe(githubItems[1]?.id);

    // 3. localhost, chrome://, and empty URLs preserved
    const localAdmin = result.items.find((i) => i.name === "Local Admin Panel") as LoginItem;
    expect(localAdmin.urls).toEqual([
      "http://localhost:3001/admin",
      "http://127.0.0.1:3001/health",
      "chrome://settings/passwords",
    ]);

    const chromeFlags = result.items.find((i) => i.name === "Chrome Internal Flags") as LoginItem;
    expect(chromeFlags.urls).toEqual(["chrome://flags"]);

    const unfiled = result.items.find((i) => i.name === "Unfiled No URL Account") as LoginItem;
    expect(unfiled.folderId).toBeNull();
    expect(unfiled.urls).toEqual([]);

    // 4. shared_folder fallback
    const shared = result.items.find((i) => i.name === "Shared Team Portal") as LoginItem;
    const sharedFolder = result.folders.find((f) => f.name === "SharedOps");
    expect(shared.folderId).toBe(sharedFolder?.id);

    // 5. Malformed custom_fields emits warning & safely preserves raw JSON in note without aborting
    const broken = result.items.find((i) => i.name === "Broken Custom Fields Entry") as LoginItem;
    expect(broken.note).toContain("Existing note text");
    expect(broken.note).toContain("[Raw Custom Fields]: [{bad-json");
    expect(result.warnings.some((w) => w.field === "custom_fields")).toBe(true);

    // 6. Very long multiline note
    const longNote = result.items.find((i) => i.name === "Long Multiline Note") as LoginItem;
    expect(longNote.note.length).toBeGreaterThan(250);
    expect(longNote.note).toContain("\n");

    // 7. credit_card and "credit card" variants
    const card1 = result.items.find((i) => i.name === "Synthetic Visa Gold") as CardItem;
    expect(card1.type).toBe("card");
    expect(card1.expiryMonth).toBe("08");
    expect(card1.expiryYear).toBe("2029");
    expect(card1.zipCode).toBe("700000");

    const card2 = result.items.find((i) => i.name === "Synthetic Backup Card") as CardItem;
    expect(card2.type).toBe("card");
    expect(card2.expiryMonth).toBe("12");
    expect(card2.expiryYear).toBe("2030");

    // 8. identity with Vietnamese diacritics
    const identity = result.items.find(
      (i) => i.name === "Hồ sơ Cá nhân Nguyễn Văn An",
    ) as IdentityItem;
    expect(identity.type).toBe("identity");
    expect(identity.fullName).toBe("Nguyễn Văn An");
    expect(identity.city).toBe("Hồ Chí Minh");

    // 9. note
    const secNote = result.items.find((i) => i.name === "Ghi chú Bảo mật Hệ thống") as NoteItem;
    expect(secNote.type).toBe("note");
    expect(secNote.content).toContain("Không chia sẻ khóa khôi phục");
  });

  it("parses Chrome/Edge CSV, Firefox CSV, Bitwarden JSON, 1Password CSV & .1pux, and LastPass CSV", () => {
    // Chrome/Edge
    const chrome = parseChromeEdgeCsv(loadFixture("chrome-edge.csv"), { vaultId: VAULT_ID });
    expect(chrome.items).toHaveLength(3);
    expect((chrome.items[1] as LoginItem).note).toBe("Multiline\nbrowser note");
    expect(chrome.items[2]?.name).toBe("no-name.example.org");

    // Firefox
    const firefox = parseFirefoxCsv(loadFixture("firefox.csv"), { vaultId: VAULT_ID });
    expect(firefox.items).toHaveLength(2); // skips chrome://FirefoxAccounts
    expect((firefox.items[0] as LoginItem).urls).toContain("https://example.org/auth");
    expect(firefox.items[1]?.customFields[0]?.value).toBe("CorpRealm");

    // Bitwarden JSON
    const bw = parseBitwardenJson(loadFixture("bitwarden.json"), { vaultId: VAULT_ID });
    expect(bw.folders).toHaveLength(2);
    expect(bw.items).toHaveLength(4);
    expect(bw.items.map((i) => i.type)).toEqual(["login", "note", "card", "identity"]);
    expect(() =>
      parseBitwardenJson(JSON.stringify({ encrypted: true, items: [] }), { vaultId: VAULT_ID }),
    ).toThrow();

    // 1Password CSV
    const opCsv = parseOnePasswordCsv(loadFixture("onepassword.csv"), { vaultId: VAULT_ID });
    expect(opCsv.items).toHaveLength(2);
    expect(opCsv.tags.map((t) => t.name)).toEqual(["work", "cloud", "security"]);
    expect(opCsv.items[1]?.type).toBe("note");

    // 1Password .1pux zip
    const onePuxPayload = {
      accounts: [
        {
          vaults: [
            {
              attrs: { name: "Personal Vault" },
              items: [
                {
                  categoryUuid: "001",
                  favIndex: 1,
                  overview: {
                    title: "1PUX Login",
                    url: "https://1pux.example.com",
                    tags: ["dev"],
                  },
                  details: {
                    notesPlain: "1PUX notes",
                    loginFields: [
                      { designation: "username", value: "pux-user" },
                      { designation: "password", value: "Pux!Pass#99" },
                    ],
                    sections: [
                      {
                        title: "Security",
                        fields: [{ title: "OTP", value: { totp: "JBSWY3DPEHPK3PXP" } }],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const zipBytes = zipSync({ "export.data": utf8ToBytes(JSON.stringify(onePuxPayload)) });
    const op1pux = parseOnePassword1pux(zipBytes, { vaultId: VAULT_ID });
    expect(op1pux.folders[0]?.name).toBe("Personal Vault");
    expect(op1pux.items).toHaveLength(1);
    expect((op1pux.items[0] as LoginItem).totp).toBe("JBSWY3DPEHPK3PXP");

    // LastPass CSV
    const lp = parseLastPassCsv(loadFixture("lastpass.csv"), { vaultId: VAULT_ID });
    expect(lp.folders.map((f) => f.name)).toEqual(["Work", "Infra", "Personal"]);
    expect(lp.items).toHaveLength(2);
    expect(lp.items[0]?.favorite).toBe(true);
    expect(lp.items[1]?.type).toBe("note");
  });

  it("exports & imports encrypted .vaultkey.json and neutralizes CSV formula injection in plain CSV export", async () => {
    const imported = parseNordPassCsv(loadFixture("nordpass-comprehensive.csv"), {
      vaultId: VAULT_ID,
    });
    const exportPassword = "Export!Secret#Password2026";

    const encryptedExport = await exportEncryptedVaultJson(
      { items: imported.items, folders: imported.folders, tags: [] },
      exportPassword,
    );
    expect(encryptedExport.format).toBe("vaultkey-export");
    expect(encryptedExport.v).toBe(1);
    expect(encryptedExport.envelope.alg).toBe("xchacha20poly1305");

    const decryptedExport = await importEncryptedVaultJson(
      JSON.stringify(encryptedExport),
      exportPassword,
    );
    expect(decryptedExport.items).toHaveLength(imported.items.length);
    expect(decryptedExport.folders).toHaveLength(imported.folders.length);

    await expect(
      importEncryptedVaultJson(encryptedExport, "Wrong!ExportPassword"),
    ).rejects.toThrow();

    // Tampered ciphertext rejected
    const tampered = {
      ...encryptedExport,
      envelope: {
        ...encryptedExport.envelope,
        ciphertext: `${encryptedExport.envelope.ciphertext.slice(0, -2)}AA`,
      },
    };
    await expect(importEncryptedVaultJson(tampered, exportPassword)).rejects.toThrow();

    // Plain CSV export with formula-injection neutralization
    const now = "2026-12-07T15:00:00.000Z";
    const dangerousItems: LoginItem[] = [
      {
        id: "77777777-7777-4777-8777-777777777701",
        vaultId: VAULT_ID,
        folderId: null,
        tagIds: [],
        type: "login",
        name: "=CMD('calc')",
        username: "+1+1",
        password: "-2+3",
        urls: ["@SUM(A1:A2)"],
        favorite: false,
        note: "\tleading tab",
        customFields: [],
        createdAt: now,
        updatedAt: now,
      },
    ];
    const csvOut = exportItemsToPlainCsv(dangerousItems);
    const parsedRows = parseCsvRows(csvOut);
    expect(parsedRows).toHaveLength(2);
    const dataRow = parsedRows[1] ?? [];
    expect(dataRow[1]).toBe("'=CMD('calc')");
    expect(dataRow[3]).toBe("'+1+1");
    expect(dataRow[4]).toBe("'-2+3");
    expect(dataRow[5]).toBe("'@SUM(A1:A2)");
    expect(dataRow[7]).toBe("'\tleading tab");
  });
});
