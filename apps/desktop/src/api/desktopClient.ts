import type {
  AuthSuccessResponse,
  BulkImportRequest,
  ChangePasswordRequest,
  CreateFolderRequest,
  CreateItemRequest,
  CreateTagRequest,
  DeleteAccountRequest,
  ItemVersionDto,
  LoginRequest,
  LoginResponse,
  MfaVerifyRequest,
  PreloginResponse,
  RegisterRequest,
  SessionDto,
  SyncEntityFolder,
  SyncEntityItem,
  SyncEntityTag,
  SyncResponse,
  UpdateFolderRequest,
  UpdateItemRequest,
  UpdateTagRequest,
} from "@vaultkey/core";
import type { TauriBridge } from "../tauri/bridge.js";

export class DesktopApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;
  public readonly serverEntity?: SyncEntityItem | SyncEntityFolder | SyncEntityTag;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
    serverEntity?: SyncEntityItem | SyncEntityFolder | SyncEntityTag;
  }) {
    super(params.message);
    this.name = "DesktopApiError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.serverEntity = params.serverEntity;
  }
}

const SKIP_REFRESH_PATHS = new Set([
  "/api/v1/auth/prelogin",
  "/api/v1/auth/register",
  "/api/v1/auth/login",
  "/api/v1/auth/mfa/verify",
  "/api/v1/auth/refresh",
]);

export interface DesktopApiClientOptions {
  baseUrl?: string;
  bridge: TauriBridge;
  fetchImpl?: typeof fetch;
  onSessionExpired?: () => void;
}

export class DesktopApiClient {
  private readonly baseUrl: string;
  private readonly bridge: TauriBridge;
  private readonly fetchImpl: typeof fetch;
  private readonly onSessionExpired?: () => void;
  private accessToken: string | null = null;
  private refreshInFlight: Promise<string | null> | null = null;

  constructor(options: DesktopApiClientOptions) {
    const envBase =
      typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL
        ? String(import.meta.env.VITE_API_BASE_URL)
        : "http://localhost:3001";
    this.baseUrl = (options.baseUrl ?? envBase).replace(/\/+$/, "");
    this.bridge = options.bridge;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onSessionExpired = options.onSessionExpired;
  }

  public setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  public getAccessToken(): string | null {
    return this.accessToken;
  }

  private async persistRefreshToken(token?: string): Promise<void> {
    if (token) {
      await this.bridge.invoke("secret_save_refresh_token", { token });
    }
  }

  public async clearStoredRefreshToken(): Promise<void> {
    try {
      await this.bridge.invoke("secret_clear_refresh_token");
    } catch {
      // Ignore if already absent
    }
  }

  private async requestRaw(
    path: string,
    init: {
      method?: "GET" | "POST" | "PUT" | "DELETE";
      body?: unknown;
      retryOn401?: boolean;
    } = {},
  ): Promise<Response> {
    const method = init.method ?? "GET";
    const headers = new Headers();
    headers.set("X-VaultKey-Client", "desktop");

    if (this.accessToken) {
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }

    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers.set("Content-Type", "application/json");
      serializedBody = JSON.stringify(init.body);
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: serializedBody,
    });

    if (res.status === 401 && init.retryOn401 !== false && !SKIP_REFRESH_PATHS.has(path)) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        return this.requestRaw(path, { ...init, retryOn401: false });
      }
      this.onSessionExpired?.();
    }

    return res;
  }

  private async requestJson<T>(
    path: string,
    init: {
      method?: "GET" | "POST" | "PUT" | "DELETE";
      body?: unknown;
    } = {},
  ): Promise<T> {
    const res = await this.requestRaw(path, init);
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }

    if (!res.ok) {
      const errObj = parsed["error"] as
        { code?: string; message?: string; details?: Record<string, unknown> } | undefined;
      throw new DesktopApiError({
        status: res.status,
        code: errObj?.code ?? `HTTP_${res.status}`,
        message: errObj?.message ?? (res.statusText || "Request failed"),
        details: errObj?.details,
        serverEntity: parsed["serverEntity"] as
          SyncEntityItem | SyncEntityFolder | SyncEntityTag | undefined,
      });
    }

    return parsed as T;
  }

  public async tryRefresh(): Promise<string | null> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    this.refreshInFlight = (async () => {
      try {
        const refreshToken = await this.bridge.invoke<string | null>("secret_load_refresh_token");
        if (!refreshToken) {
          return null;
        }

        const headers = new Headers();
        headers.set("X-VaultKey-Client", "desktop");
        headers.set("Content-Type", "application/json");

        const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: "POST",
          headers,
          body: JSON.stringify({ refreshToken }),
        });

        if (!res.ok) {
          this.accessToken = null;
          if (res.status === 401) {
            await this.clearStoredRefreshToken();
          }
          return null;
        }

        const data = (await res.json()) as { accessToken?: string; refreshToken?: string };
        if (data.refreshToken) {
          await this.persistRefreshToken(data.refreshToken);
        }
        if (data.accessToken) {
          this.accessToken = data.accessToken;
          return data.accessToken;
        }
        return null;
      } catch {
        return null;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  public async prelogin(email: string): Promise<PreloginResponse> {
    return this.requestJson<PreloginResponse>("/api/v1/auth/prelogin", {
      method: "POST",
      body: { email },
    });
  }

  public async register(payload: RegisterRequest): Promise<AuthSuccessResponse> {
    const res = await this.requestJson<AuthSuccessResponse>("/api/v1/auth/register", {
      method: "POST",
      body: payload,
    });
    this.accessToken = res.accessToken;
    await this.persistRefreshToken(res.refreshToken);
    return res;
  }

  public async login(payload: LoginRequest): Promise<LoginResponse> {
    const res = await this.requestJson<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: payload,
    });
    if (res.status === "authenticated") {
      this.accessToken = res.accessToken;
      await this.persistRefreshToken(res.refreshToken);
    }
    return res;
  }

  public async verifyMfa(payload: MfaVerifyRequest): Promise<AuthSuccessResponse> {
    const res = await this.requestJson<AuthSuccessResponse>("/api/v1/auth/mfa/verify", {
      method: "POST",
      body: payload,
    });
    this.accessToken = res.accessToken;
    await this.persistRefreshToken(res.refreshToken);
    return res;
  }

  public async getWebAuthnLoginOptions(mfaToken: string): Promise<{
    challengeId: string | null;
    options: Record<string, unknown>;
  }> {
    return this.requestJson("/api/v1/auth/webauthn/login/options", {
      method: "POST",
      body: { mfaToken },
    });
  }

  public async logout(): Promise<void> {
    try {
      await this.requestJson("/api/v1/auth/logout", {
        method: "POST",
      });
    } finally {
      this.accessToken = null;
      await this.clearStoredRefreshToken();
    }
  }

  public async changePassword(
    payload: ChangePasswordRequest,
  ): Promise<{ ok: true; keyVersion: number }> {
    return this.requestJson("/api/v1/auth/change-password", {
      method: "POST",
      body: payload,
    });
  }

  public async deleteAccount(payload: DeleteAccountRequest): Promise<void> {
    await this.requestJson("/api/v1/auth/account", {
      method: "DELETE",
      body: payload,
    });
    this.accessToken = null;
    await this.clearStoredRefreshToken();
  }

  public async sync(vaultId: string, cursor: number, limit = 200): Promise<SyncResponse> {
    const params = new URLSearchParams({
      vaultId,
      cursor: String(cursor),
      limit: String(limit),
    });
    return this.requestJson<SyncResponse>(`/api/v1/sync?${params.toString()}`, {
      method: "GET",
    });
  }

  public async createItem(
    vaultId: string,
    payload: CreateItemRequest,
  ): Promise<{ item: SyncEntityItem }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/items`, {
      method: "POST",
      body: payload,
    });
  }

  public async updateItem(
    vaultId: string,
    id: string,
    payload: UpdateItemRequest,
  ): Promise<{ item: SyncEntityItem }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/items/${id}`, {
      method: "PUT",
      body: payload,
    });
  }

  public async deleteItem(
    vaultId: string,
    id: string,
    baseRevision: number,
    permanent = false,
  ): Promise<
    { purged: true; entityId: string; syncSeq: number } | { purged: false; item: SyncEntityItem }
  > {
    const params = new URLSearchParams({
      baseRevision: String(baseRevision),
      permanent: String(permanent),
    });
    return this.requestJson(`/api/v1/vaults/${vaultId}/items/${id}?${params.toString()}`, {
      method: "DELETE",
    });
  }

  public async restoreItem(vaultId: string, id: string): Promise<{ item: SyncEntityItem }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/items/${id}/restore`, {
      method: "POST",
    });
  }

  public async createFolder(
    vaultId: string,
    payload: CreateFolderRequest,
  ): Promise<{ folder: SyncEntityFolder }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/folders`, {
      method: "POST",
      body: payload,
    });
  }

  public async updateFolder(
    vaultId: string,
    id: string,
    payload: UpdateFolderRequest,
  ): Promise<{ folder: SyncEntityFolder }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/folders/${id}`, {
      method: "PUT",
      body: payload,
    });
  }

  public async deleteFolder(
    vaultId: string,
    id: string,
    baseRevision: number,
    permanent = false,
  ): Promise<
    | { purged: true; entityId: string; syncSeq: number }
    | { purged: false; folder: SyncEntityFolder }
  > {
    const params = new URLSearchParams({
      baseRevision: String(baseRevision),
      permanent: String(permanent),
    });
    return this.requestJson(`/api/v1/vaults/${vaultId}/folders/${id}?${params.toString()}`, {
      method: "DELETE",
    });
  }

  public async createTag(
    vaultId: string,
    payload: CreateTagRequest,
  ): Promise<{ tag: SyncEntityTag }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/tags`, {
      method: "POST",
      body: payload,
    });
  }

  public async updateTag(
    vaultId: string,
    id: string,
    payload: UpdateTagRequest,
  ): Promise<{ tag: SyncEntityTag }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/tags/${id}`, {
      method: "PUT",
      body: payload,
    });
  }

  public async deleteTag(
    vaultId: string,
    id: string,
    baseRevision: number,
    permanent = false,
  ): Promise<
    { purged: true; entityId: string; syncSeq: number } | { purged: false; tag: SyncEntityTag }
  > {
    const params = new URLSearchParams({
      baseRevision: String(baseRevision),
      permanent: String(permanent),
    });
    return this.requestJson(`/api/v1/vaults/${vaultId}/tags/${id}?${params.toString()}`, {
      method: "DELETE",
    });
  }

  public async bulkImport(
    vaultId: string,
    payload: BulkImportRequest,
  ): Promise<{ imported: { folders: number; tags: number; items: number } }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/import`, {
      method: "POST",
      body: payload,
    });
  }

  public async fetchFaviconBlob(domain: string): Promise<Blob | null> {
    try {
      const params = new URLSearchParams({ domain });
      const res = await this.requestRaw(`/api/v1/proxy/favicon?${params.toString()}`, {
        method: "GET",
      });
      if (!res.ok) return null;
      return await res.blob();
    } catch {
      return null;
    }
  }

  public async checkHibpPrefix(prefix5: string): Promise<string> {
    const res = await this.requestRaw(`/api/v1/security/hibp/${encodeURIComponent(prefix5)}`, {
      method: "GET",
    });
    if (!res.ok) {
      throw new DesktopApiError({
        status: res.status,
        code: `HTTP_${res.status}`,
        message: res.statusText || "Failed to query HIBP prefix",
      });
    }
    return res.text();
  }

  public async getItemVersions(
    vaultId: string,
    itemId: string,
  ): Promise<{ versions: ItemVersionDto[] }> {
    return this.requestJson(`/api/v1/vaults/${vaultId}/items/${itemId}/versions`, {
      method: "GET",
    });
  }

  public async setupTotp2fa(): Promise<{ otpauthUri: string; secret: string }> {
    return this.requestJson("/api/v1/auth/2fa/totp/setup", {
      method: "POST",
    });
  }

  public async verifyTotp2fa(code: string): Promise<{ enabled: true; backupCodes: string[] }> {
    return this.requestJson("/api/v1/auth/2fa/totp/verify", {
      method: "POST",
      body: { code },
    });
  }

  public async disableTotp2fa(payload: {
    authKey: string;
    code?: string;
  }): Promise<{ enabled: false }> {
    return this.requestJson("/api/v1/auth/2fa/totp", {
      method: "DELETE",
      body: payload,
    });
  }

  public async regenerateBackupCodes(authKey: string): Promise<{ backupCodes: string[] }> {
    return this.requestJson("/api/v1/auth/2fa/backup-codes/regenerate", {
      method: "POST",
      body: { authKey },
    });
  }

  public async listWebAuthnCredentials(): Promise<{
    credentials: Array<{
      id: string;
      credentialId: string;
      name: string;
      transports: string[];
      createdAt: string;
      lastUsedAt: string | null;
    }>;
  }> {
    return this.requestJson("/api/v1/auth/webauthn", {
      method: "GET",
    });
  }

  public async getWebAuthnRegisterOptions(): Promise<{
    challengeId: string;
    options: Record<string, unknown>;
  }> {
    return this.requestJson("/api/v1/auth/webauthn/register/options", {
      method: "POST",
    });
  }

  public async verifyWebAuthnRegister(payload: {
    challengeId: string;
    name: string;
    response: Record<string, unknown>;
  }): Promise<{
    credential: {
      id: string;
      credentialId: string;
      name: string;
      transports: string[];
      createdAt: string;
    };
  }> {
    return this.requestJson("/api/v1/auth/webauthn/register/verify", {
      method: "POST",
      body: payload,
    });
  }

  public async deleteWebAuthnCredential(id: string): Promise<{ ok: true }> {
    return this.requestJson(`/api/v1/auth/webauthn/${id}`, {
      method: "DELETE",
    });
  }

  public async listSessions(): Promise<{ sessions: SessionDto[] }> {
    return this.requestJson("/api/v1/sessions", {
      method: "GET",
    });
  }

  public async revokeSession(id: string): Promise<{ ok: true }> {
    return this.requestJson(`/api/v1/sessions/${id}`, {
      method: "DELETE",
    });
  }

  public async revokeOtherSessions(): Promise<{ ok: true; revokedCount: number }> {
    return this.requestJson("/api/v1/sessions", {
      method: "DELETE",
    });
  }
}
