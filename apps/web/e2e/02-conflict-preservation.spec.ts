import { expect, test } from "@playwright/test";
import {
  DEFAULT_MASTER_PASSWORD,
  addLoginItem,
  getItemCard,
  loginUser,
  makeSyntheticEmail,
  signUpUser,
  triggerSyncAndWait,
  waitForSyncIdle,
} from "./helpers.js";

test.describe("M6B.2 Offline Colliding-Edit Conflict Preservation", () => {
  test("409 REVISION_CONFLICT preserves both server version and Conflict Copy without silent overwrite", async ({
    browser,
  }) => {
    const email = makeSyntheticEmail("conflict");
    const baseName = "Shared Cloud Console";
    const offlineNameA = "Shared Cloud Console - Offline Edit A";
    const offlinePasswordA = "OfflinePassA!2026#Secret";
    const onlineNameB = "Shared Cloud Console - Online Edit B";
    const onlinePasswordB = "OnlinePassB!2026#Secret";

    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      // 1. Context A creates item at revision 1
      await signUpUser(pageA, email, DEFAULT_MASTER_PASSWORD);
      await addLoginItem(pageA, {
        name: baseName,
        username: "ops@example.test",
        password: "InitialPass!Rev1",
        url: "https://console.example.test",
      });
      await getItemCard(pageA, baseName).click();
      await expect(pageA.getByText("Rev 1", { exact: true })).toBeVisible();

      // 2. Context B logs in and syncs revision 1
      await loginUser(pageB, email, DEFAULT_MASTER_PASSWORD);
      await triggerSyncAndWait(pageB);
      await getItemCard(pageB, baseName).click();
      await expect(pageB.getByText("Rev 1", { exact: true })).toBeVisible();

      // 3. Context A goes offline, edits item, and queues mutation in IndexedDB
      await contextA.setOffline(true);
      await expect(pageA.getByText("Offline", { exact: true })).toBeVisible();

      await pageA.getByRole("button", { name: "Edit", exact: true }).click();
      await pageA.locator("#item-name").fill(offlineNameA);
      await pageA.locator("#login-password").fill(offlinePasswordA);
      await pageA.getByRole("button", { name: "Save" }).click();
      await expect(pageA.getByText("1 pending")).toBeVisible();

      // 4. Context B (online) edits the same item and syncs (bumps server revision to 2)
      await pageB.getByRole("button", { name: "Edit", exact: true }).click();
      await pageB.locator("#item-name").fill(onlineNameB);
      await pageB.locator("#login-password").fill(onlinePasswordB);
      await pageB.getByRole("button", { name: "Save" }).click();
      await waitForSyncIdle(pageB);
      await expect(pageB.getByText("Rev 2", { exact: true })).toBeVisible();

      // 5. Context A comes back online and syncs -> 409 conflict triggers conflict preservation
      await contextA.setOffline(false);
      await expect(pageA.getByText("Online", { exact: true })).toBeVisible();
      await triggerSyncAndWait(pageA);

      const serverCardA = getItemCard(pageA, onlineNameB);
      const conflictCopyName = `${offlineNameA} (Conflict Copy)`;
      const conflictCardA = getItemCard(pageA, conflictCopyName);

      await expect(serverCardA).toBeVisible();
      await expect(conflictCardA).toBeVisible();

      // Inspect server version in Context A
      await serverCardA.click();
      await expect(pageA.getByText("Rev 2", { exact: true })).toBeVisible();

      // Inspect conflict copy in Context A and resolve via Keep as separate item
      await conflictCardA.click();
      await expect(pageA.getByTestId("conflict-banner")).toBeVisible();
      await expect(pageA.getByText("Sync conflict detected")).toBeVisible();

      await pageA.getByRole("button", { name: "Keep as separate item" }).click();
      await waitForSyncIdle(pageA);
      await expect(pageA.getByTestId("conflict-banner")).toHaveCount(0);

      // Verify both items survive in Context A and sync cleanly to Context B
      await expect(serverCardA).toBeVisible();
      await expect(conflictCardA).toBeVisible();

      await triggerSyncAndWait(pageB);
      await expect(getItemCard(pageB, onlineNameB)).toBeVisible();
      await expect(getItemCard(pageB, conflictCopyName)).toBeVisible();
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
