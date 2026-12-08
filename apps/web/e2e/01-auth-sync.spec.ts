import { expect, test } from "@playwright/test";
import {
  DEFAULT_MASTER_PASSWORD,
  addLoginItem,
  getItemCard,
  loginUser,
  makeSyntheticEmail,
  signUpUser,
  triggerSyncAndWait,
} from "./helpers.js";

test.describe("M6B.1 Full Auth, Lock/Unlock & Multi-Client Sync", () => {
  test("signup -> add item -> lock -> unlock -> sync across 2 browser contexts", async ({
    browser,
  }) => {
    const email = makeSyntheticEmail("auth-sync");
    const itemName = "Acme Zero-Knowledge Portal";
    const itemUsername = "alice.synthetic@vaultkey.test";
    const itemPassword = "VaultItem#Pass!2026";
    const itemUrl = "https://portal.acme.example.invalid";
    const itemTotp =
      "otpauth://totp/Acme:alice.synthetic@vaultkey.test?secret=JBSWY3DPEHPK3PXP&issuer=Acme";

    // Context A: Sign up, acknowledge Recovery Key Emergency Kit, enter vault
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await signUpUser(pageA, email, DEFAULT_MASTER_PASSWORD);

      // Add a Login item with URL and TOTP
      await addLoginItem(pageA, {
        name: itemName,
        username: itemUsername,
        password: itemPassword,
        url: itemUrl,
        totp: itemTotp,
      });

      const itemCardA = getItemCard(pageA, itemName);
      await expect(itemCardA).toBeVisible();

      // Lock vault via Ctrl+L shortcut
      await pageA.keyboard.press("Control+l");
      await expect(pageA.getByRole("heading", { name: "Vault locked" })).toBeVisible();
      await expect(pageA.getByText(email)).toBeVisible();

      // Unlock with master password
      await pageA.locator("#unlock-password").fill(DEFAULT_MASTER_PASSWORD);
      await pageA.getByRole("button", { name: "Unlock vault" }).click();
      await expect(pageA.getByRole("button", { name: "Lock vault" })).toBeVisible();

      // Verify item is still decrypted & intact after lock/unlock
      await getItemCard(pageA, itemName).click();
      await expect(pageA.getByRole("heading", { name: itemName })).toBeVisible();
      await expect(pageA.getByRole("main").getByText(itemUsername, { exact: true })).toBeVisible();
      await expect(pageA.getByRole("main").getByText(itemUrl, { exact: true })).toBeVisible();
      await pageA.getByRole("button", { name: "Reveal" }).click();
      await expect(pageA.getByRole("main").getByText(itemPassword, { exact: true })).toBeVisible();
      await expect(pageA.getByTestId("totp-code")).toHaveText(/^\d{3}\s\d{3}$/);

      // Context B: Separate browser context logs in with same credentials and syncs
      const contextB = await browser.newContext();
      const pageB = await contextB.newPage();

      try {
        await loginUser(pageB, email, DEFAULT_MASTER_PASSWORD);
        await triggerSyncAndWait(pageB);

        const itemCardB = getItemCard(pageB, itemName);
        await expect(itemCardB).toBeVisible();
        await itemCardB.click();

        await expect(pageB.getByRole("heading", { name: itemName })).toBeVisible();
        await expect(
          pageB.getByRole("main").getByText(itemUsername, { exact: true }),
        ).toBeVisible();
        await expect(pageB.getByRole("main").getByText(itemUrl, { exact: true })).toBeVisible();
        await pageB.getByRole("button", { name: "Reveal" }).click();
        await expect(
          pageB.getByRole("main").getByText(itemPassword, { exact: true }),
        ).toBeVisible();
        await expect(pageB.getByTestId("totp-code")).toHaveText(/^\d{3}\s\d{3}$/);
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });
});
