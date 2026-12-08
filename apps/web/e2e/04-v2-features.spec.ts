import { expect, test } from "@playwright/test";
import { generateTotp } from "@vaultkey/core";
import {
  DEFAULT_MASTER_PASSWORD,
  addLoginItem,
  getItemCard,
  makeSyntheticEmail,
  signUpUser,
  waitForSyncIdle,
} from "./helpers.js";

test.describe("M6B.4 V2 Flows (TOTP Live Code, Watchtower, Version History, 2FA & Sessions)", () => {
  test("verifies live TOTP, Watchtower HIBP/weak/reused/2FA score, item version restore, TOTP 2FA setup, and session revocation", async ({
    browser,
  }) => {
    const email = makeSyntheticEmail("v2-flows");
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await signUpUser(pageA, email, DEFAULT_MASTER_PASSWORD);

      // 1. Add items:
      // - Item 1: uses mocked breached password "password" + TOTP configured
      // - Items 2 & 3: reuse weak password "weakreuse1" without TOTP
      await addLoginItem(pageA, {
        name: "Primary TOTP Account",
        username: "totp-user@example.test",
        password: "password",
        url: "https://totp.example.test",
        totp: "otpauth://totp/Example:totp-user@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Example",
      });

      await addLoginItem(pageA, {
        name: "Reused Login One",
        username: "reuse-one",
        password: "pass1234",
        url: "https://reuse1.example.test",
      });

      await addLoginItem(pageA, {
        name: "Reused Login Two",
        username: "reuse-two",
        password: "pass1234",
        url: "https://reuse2.example.test",
      });

      // Verify live 6-digit TOTP code + countdown on Primary TOTP Account
      await getItemCard(pageA, "Primary TOTP Account").click();
      await expect(pageA.getByTestId("totp-code")).toHaveText(/^\d{3}\s\d{3}$/);
      await expect(pageA.getByTestId("totp-remaining")).toHaveText(/^\d+s$/);

      // 2. Open Watchtower and verify weak / reused / missing-2FA / mocked-HIBP compromised & score
      await pageA.getByRole("button", { name: "Watchtower" }).click();
      await expect(pageA.getByRole("heading", { name: "Watchtower" })).toBeVisible();
      await expect(pageA.getByText(/HIBP k-anonymity verified/)).toBeVisible();

      const scoreText = await pageA.getByTestId("watchtower-score").innerText();
      const score = Number.parseInt(scoreText.trim(), 10);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThan(100);

      await expect(pageA.getByTestId("watchtower-cat-compromised")).toContainText("1");
      await expect(pageA.getByTestId("watchtower-cat-weak")).toContainText("3");
      await expect(pageA.getByTestId("watchtower-cat-reused")).toContainText("2");
      await expect(pageA.getByTestId("watchtower-cat-missing2fa")).toContainText("2");
      await expect(pageA.getByText("Breached (3861493×)")).toBeVisible();

      // 3. Edit Primary TOTP Account to revision 2, inspect & restore Rev 1 from Version History
      await pageA.getByRole("button", { name: "Vault", exact: true }).click();
      await getItemCard(pageA, "Primary TOTP Account").click();
      await expect(pageA.getByText("Rev 1", { exact: true })).toBeVisible();

      await pageA.getByRole("button", { name: "Edit", exact: true }).click();
      await pageA.locator("#login-password").fill("UpdatedStrongPass#2026!V2");
      await pageA.getByRole("button", { name: "Save" }).click();
      await waitForSyncIdle(pageA);
      await expect(pageA.getByText("Rev 2", { exact: true })).toBeVisible();

      await pageA.getByRole("button", { name: "View history" }).click();
      const rev1Row = pageA.getByTestId("version-row-1");
      await expect(rev1Row).toBeVisible();
      await rev1Row.getByRole("button", { name: "Reveal" }).click();
      await expect(rev1Row.getByText("password", { exact: true })).toBeVisible();

      await rev1Row.getByRole("button", { name: "Restore this version" }).click();
      await waitForSyncIdle(pageA);
      await expect(pageA.getByText("Rev 3", { exact: true })).toBeVisible();

      await pageA.getByRole("main").getByRole("button", { name: "Reveal" }).click();
      await expect(pageA.getByRole("main").getByText("password", { exact: true })).toBeVisible();

      // 4. Settings -> 2FA & Sessions: setup + verify TOTP 2FA & check 10 backup codes
      await pageA.getByRole("button", { name: "Settings" }).click();
      await pageA.getByRole("tab", { name: "2FA & Sessions" }).click();

      await pageA.getByRole("button", { name: "Set up TOTP" }).click();
      const totpSecret = (await pageA.getByTestId("totp-setup-secret").inputValue()).trim();
      expect(totpSecret.length).toBeGreaterThanOrEqual(16);

      const initialTotp = await generateTotp(totpSecret);
      await pageA.locator("#totp-verify-code").fill(initialTotp.code);
      await pageA.getByRole("button", { name: "Verify & enable" }).click();

      const backupPanel = pageA.getByTestId("backup-codes-panel");
      await expect(backupPanel).toBeVisible();
      await expect(backupPanel.locator(".font-mono")).toHaveCount(10);

      // 5. Log in from a second browser context using TOTP 2FA, then revoke its session from Context A
      const contextB = await browser.newContext();
      const pageB = await contextB.newPage();

      try {
        await pageB.goto("/");
        await pageB.locator("#login-email").fill(email);
        await pageB.locator("#login-password").fill(DEFAULT_MASTER_PASSWORD);
        await pageB.getByRole("button", { name: "Sign in" }).click();

        await expect(pageB.getByRole("heading", { name: "Two-factor verification" })).toBeVisible();
        const mfaTotp = await generateTotp(totpSecret);
        await pageB.locator("#mfa-code-input").fill(mfaTotp.code);
        await pageB.getByRole("button", { name: "Verify & sign in" }).click();

        await expect(pageB.getByRole("button", { name: "Lock vault" })).toBeVisible();
        await waitForSyncIdle(pageB);

        // Refresh sessions in Context A and revoke Context B's session
        await pageA.getByRole("button", { name: "Refresh sessions" }).click();
        const sessionRows = pageA.locator("[data-testid^='session-row-']");
        await expect(sessionRows).toHaveCount(2);

        const nonCurrentSession = sessionRows.filter({
          hasNot: pageA.getByTestId("session-current-badge"),
        });
        await expect(nonCurrentSession).toHaveCount(1);
        await nonCurrentSession.getByRole("button", { name: "Revoke", exact: true }).click();

        await expect(sessionRows).toHaveCount(1);

        // Context B's next authenticated API call (Sync now) immediately fails and locks vault
        await pageB.getByRole("button", { name: "Sync now" }).click();
        await expect(pageB.getByRole("heading", { name: "Vault locked" })).toBeVisible();
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });
});
