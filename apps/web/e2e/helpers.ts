import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";

export const DEFAULT_MASTER_PASSWORD = "Vk#E2E!Master2026$Strong";

export function makeSyntheticEmail(prefix = "e2e"): string {
  return `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}@vaultkey.test`;
}

export async function waitForSyncIdle(page: Page): Promise<void> {
  const syncButton = page.getByRole("button", { name: "Sync now" });
  await expect(syncButton).toBeVisible();
  await expect(syncButton).toBeEnabled();
  await expect(page.getByText(/^\d+ pending$/)).toHaveCount(0);
}

export async function triggerSyncAndWait(page: Page): Promise<void> {
  const syncButton = page.getByRole("button", { name: "Sync now" });
  await expect(syncButton).toBeVisible();
  if (await syncButton.isEnabled()) {
    await syncButton.click();
  }
  await waitForSyncIdle(page);
}

export async function signUpUser(
  page: Page,
  email: string,
  masterPassword: string = DEFAULT_MASTER_PASSWORD,
): Promise<{ recoveryKey: string }> {
  await page.goto("/");
  await page.getByRole("button", { name: /Create an account/i }).click();

  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-password").fill(masterPassword);
  await page.locator("#signup-confirm-password").fill(masterPassword);
  await page.getByRole("button", { name: "Create account" }).click();

  const recoveryDisplay = page.getByTestId("recovery-key-display");
  await expect(recoveryDisplay).toBeVisible();
  const recoveryKey = (await recoveryDisplay.innerText()).trim();
  expect(recoveryKey).toMatch(
    /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}-[0-9A-HJKMNP-TV-Z]{2}$/,
  );

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Enter my vault" }).click();

  await expect(page.getByRole("button", { name: "Lock vault" })).toBeVisible();
  await waitForSyncIdle(page);
  return { recoveryKey };
}

export async function loginUser(
  page: Page,
  email: string,
  masterPassword: string = DEFAULT_MASTER_PASSWORD,
): Promise<void> {
  await page.goto("/");
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(masterPassword);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("button", { name: "Lock vault" })).toBeVisible();
  await waitForSyncIdle(page);
}

export async function addLoginItem(
  page: Page,
  input: {
    name: string;
    username: string;
    password: string;
    url?: string;
    totp?: string;
    note?: string;
    waitForSync?: boolean;
  },
): Promise<void> {
  await page.getByRole("button", { name: "New item" }).click();
  await page.locator("#item-name").fill(input.name);
  await page.locator("#login-username").fill(input.username);
  await page.locator("#login-password").fill(input.password);

  if (input.totp !== undefined) {
    await page.locator("#login-totp").fill(input.totp);
  }
  if (input.url !== undefined) {
    await page.getByPlaceholder("https://example.com").first().fill(input.url);
  }
  if (input.note !== undefined) {
    await page.locator("#item-note").fill(input.note);
  }

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("[data-testid^='vault-item-']", { hasText: input.name })).toBeVisible();

  if (input.waitForSync !== false) {
    await waitForSyncIdle(page);
  }
}

export function getItemCard(page: Page, name: string) {
  return page.locator("[data-testid^='vault-item-']", { hasText: name });
}
