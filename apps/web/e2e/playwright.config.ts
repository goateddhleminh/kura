import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const serverRoot = path.resolve(__dirname, "../../server");

const testDatabaseUrl =
  process.env["E2E_DATABASE_URL"] ??
  process.env["TEST_DATABASE_URL"] ??
  "postgresql://vaultkey:vaultkey_dev_password@localhost:5432/vaultkey_test?schema=public";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    acceptDownloads: true,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "pnpm exec tsx src/index.ts",
      cwd: serverRoot,
      url: "http://127.0.0.1:3001/api/v1/health",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: "3001",
        HOST: "127.0.0.1",
        DATABASE_URL: testDatabaseUrl,
        DIRECT_URL: testDatabaseUrl,
        HIBP_MODE: "mock",
        FAVICON_MODE: "mock",
        EMAIL_MODE: "mock",
        CORS_ORIGINS: "http://localhost:5173,http://127.0.0.1:5173",
        RATE_LIMIT_MAX: "1000",
        AUTH_RATE_LIMIT_MAX: "1000",
      },
    },
    {
      command: "pnpm exec vite --port 5173 --strictPort",
      cwd: webRoot,
      url: "http://localhost:5173",
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
