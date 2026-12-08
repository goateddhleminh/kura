import { beforeEach, describe, expect, it, vi } from "vitest";
import { VaultKeyApiClient } from "../src/api/client.js";

describe("VaultKeyApiClient CSRF & Silent Refresh", () => {
  beforeEach(() => {
    document.cookie = "vk_csrf=csrf-token-123.sig; path=/";
  });

  it("sends credentials: include, X-CSRF-Token on refresh/logout, and retries 401 after silent refresh", async () => {
    const calls: Array<{
      url: string;
      method: string;
      headers: Headers;
      credentials?: RequestCredentials;
    }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers,
        credentials: init?.credentials,
      });

      if (url.startsWith("/api/v1/sync")) {
        if (headers.get("Authorization") === "Bearer expired-token") {
          return new Response(
            JSON.stringify({ error: { code: "INVALID_TOKEN", message: "Expired" } }),
            { status: 401 },
          );
        }
        return new Response(
          JSON.stringify({
            serverTime: new Date().toISOString(),
            nextCursor: 0,
            hasMore: false,
            vault: {},
            keys: {},
            items: [],
            folders: [],
            tags: [],
            purgedIds: { items: [], folders: [], tags: [] },
          }),
          { status: 200 },
        );
      }

      if (url === "/api/v1/auth/refresh") {
        expect(headers.get("X-CSRF-Token")).toBe("csrf-token-123.sig");
        return new Response(
          JSON.stringify({
            accessToken: "fresh-token",
            sessionId: "22222222-2222-4222-8222-222222222222",
          }),
          { status: 200 },
        );
      }

      if (url === "/api/v1/auth/logout") {
        expect(headers.get("X-CSRF-Token")).toBe("csrf-token-123.sig");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      return new Response("{}", { status: 200 });
    });

    const client = new VaultKeyApiClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    client.setAccessToken("expired-token");

    await client.sync("33333333-3333-4333-8333-333333333333", 0);

    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toContain("/api/v1/sync");
    expect(calls[0]?.credentials).toBe("include");
    expect(calls[1]?.url).toBe("/api/v1/auth/refresh");
    expect(calls[1]?.headers.get("X-CSRF-Token")).toBe("csrf-token-123.sig");
    expect(calls[2]?.url).toContain("/api/v1/sync");
    expect(calls[2]?.headers.get("Authorization")).toBe("Bearer fresh-token");

    await client.logout();
    expect(calls[3]?.url).toBe("/api/v1/auth/logout");
    expect(calls[3]?.headers.get("X-CSRF-Token")).toBe("csrf-token-123.sig");
    expect(client.getAccessToken()).toBeNull();
  });
});
