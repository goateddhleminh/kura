import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { importEncryptedVaultJson, parseCsvRows } from "@vaultkey/core";
import {
  DEFAULT_MASTER_PASSWORD,
  getItemCard,
  makeSyntheticEmail,
  signUpUser,
  waitForSyncIdle,
} from "./helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NORDPASS_FIXTURE_PATH = path.resolve(
  __dirname,
  "../../../packages/core/test/fixtures/nordpass-comprehensive.csv",
);

test.describe("M6B.3 Import & Export (NordPass 26-col CSV, Encrypted JSON, Plain CSV)", () => {
  test("imports NordPass 26-col CSV with Vietnamese/special items and exports Encrypted JSON & Plain CSV", async ({
    page,
  }) => {
    const email = makeSyntheticEmail("import-export");
    const exportPassphrase = "ExportBackup!Passphrase#2026";

    await signUpUser(page, email, DEFAULT_MASTER_PASSWORD);

    // 1. Navigate to Import / Export tab
    await page.getByRole("button", { name: "Import / Export" }).click();
    await expect(page.getByRole("heading", { name: "Import & Export" })).toBeVisible();

    // 2. Upload NordPass 26-column comprehensive CSV fixture
    await page.locator("#ie-file").setInputFiles(NORDPASS_FIXTURE_PATH);
    await expect(page.getByText(/nordpass-comprehensive\.csv/)).toBeVisible();

    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByRole("heading", { name: "Import dry-run preview" })).toBeVisible();
    await expect(page.getByText("Parser warnings (1)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm import (13 items)" })).toBeVisible();

    // Confirm import and wait for server sync
    await page.getByRole("button", { name: "Confirm import (13 items)" }).click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Import" })
        .getByText("Imported 13 items, 5 folders, and 0 tags."),
    ).toBeVisible();
    await waitForSyncIdle(page);

    // 3. Switch back to Vault and verify imported Vietnamese / special URL / custom field / TOTP items
    await page.getByRole("button", { name: "Vault", exact: true }).click();
    await expect(page.getByText("13 items", { exact: true })).toBeVisible();

    // Vietnamese bank item with nested folder, custom fields, and TOTP
    await getItemCard(page, "Tài khoản Ngân hàng Việt Nam").click();
    await expect(page.getByRole("heading", { name: "Tài khoản Ngân hàng Việt Nam" })).toBeVisible();
    await expect(page.getByText("Ngân Hàng", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Mã chi nhánh")).toBeVisible();
    await expect(page.getByText("HCM-01")).toBeVisible();
    await expect(page.getByTestId("totp-code")).toHaveText(/^\d{3}\s\d{3}$/);

    // chrome:// and http://localhost URLs
    await getItemCard(page, "Chrome Internal Flags").click();
    await expect(page.getByRole("main").getByText("chrome://flags", { exact: true })).toBeVisible();

    await getItemCard(page, "Local Admin Panel").click();
    await expect(
      page.getByRole("main").getByText("http://localhost:3001/admin", { exact: true }),
    ).toBeVisible();

    // Vietnamese Identity
    await getItemCard(page, "Hồ sơ Cá nhân Nguyễn Văn An").click();
    await expect(page.getByText("Nguyễn Văn An").first()).toBeVisible();

    // 4. Export Encrypted JSON (.vaultkey.json) and verify decryption with @vaultkey/core
    await page.getByRole("button", { name: "Import / Export" }).click();
    await page.getByRole("tab", { name: "Export" }).click();
    await expect(
      page.getByText("13 active items, 5 folders, 0 tags ready for export."),
    ).toBeVisible();

    await page.locator("#ie-export-pass").fill(exportPassphrase);
    await page.locator("#ie-export-pass-confirm").fill(exportPassphrase);

    const encryptedDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .vaultkey.json" }).click();
    const encryptedDownload = await encryptedDownloadPromise;
    expect(encryptedDownload.suggestedFilename()).toMatch(/^vaultkey-backup-.*\.vaultkey\.json$/);

    const encryptedPath = await encryptedDownload.path();
    expect(encryptedPath).toBeTruthy();
    const encryptedRaw = readFileSync(encryptedPath!, "utf8");
    const decrypted = await importEncryptedVaultJson(encryptedRaw, exportPassphrase);
    expect(decrypted.items).toHaveLength(13);
    expect(decrypted.folders).toHaveLength(5);
    expect(decrypted.items.some((it) => it.name === "Tài khoản Ngân hàng Việt Nam")).toBe(true);

    // 5. Export Plain CSV: verify warning checkbox & Master Password re-auth enforcement
    await page.getByRole("button", { name: "Export plain CSV…" }).click();
    await expect(
      page.getByRole("heading", { name: "Security Warning: Unencrypted Export" }),
    ).toBeVisible();

    const ackCheckbox = page.getByRole("checkbox", {
      name: /completely unencrypted/i,
    });
    const reauthInput = page.locator("#ie-reauth-password");
    const downloadCsvBtn = page.getByRole("button", { name: "Verify & download CSV" });

    // Unchecked checkbox must block export
    await reauthInput.fill(DEFAULT_MASTER_PASSWORD);
    await downloadCsvBtn.click();
    await expect(page.getByRole("alert")).toContainText(
      "Please acknowledge the security warning before exporting.",
    );

    // Wrong master password must fail re-authentication
    await ackCheckbox.check();
    await reauthInput.fill("WrongMasterPassword!999");
    await downloadCsvBtn.click();
    await expect(page.getByRole("alert")).toContainText("Incorrect Master Password.");

    // Valid master password downloads Plain CSV
    await reauthInput.fill(DEFAULT_MASTER_PASSWORD);
    const plainCsvPromise = page.waitForEvent("download");
    await downloadCsvBtn.click();
    const plainCsvDownload = await plainCsvPromise;
    expect(plainCsvDownload.suggestedFilename()).toMatch(/^vaultkey-plain-.*\.csv$/);

    const plainCsvPath = await plainCsvDownload.path();
    expect(plainCsvPath).toBeTruthy();
    const plainCsvText = readFileSync(plainCsvPath!, "utf8");
    const csvRows = parseCsvRows(plainCsvText);
    expect(csvRows[0]).toEqual([
      "type",
      "name",
      "folder",
      "username",
      "password",
      "urls",
      "totp",
      "note",
      "favorite",
      "custom_fields",
    ]);
    expect(csvRows.length).toBe(14);
    expect(plainCsvText).toContain("Tài khoản Ngân hàng Việt Nam");
    expect(plainCsvText).toContain("chrome://flags");
    expect(plainCsvText).toContain("http://localhost:3001/admin");
  });
});
