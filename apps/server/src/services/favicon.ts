import { lookup } from "node:dns/promises";
import net from "node:net";
import type { ServerConfig } from "../config.js";
import { AppError } from "../middleware/error-handler.js";

const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

const MAX_FAVICON_BYTES = 256 * 1024;

const ALLOWED_FAVICON_MIME_TYPES = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/webp",
  "image/jpeg",
  "image/gif",
]);

// 1x1 transparent PNG
const MOCK_PNG_FAVICON = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.split("%")[0] ?? ip;
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    const firstColon = lower.indexOf(":");
    const firstHextet = firstColon > 0 ? Number.parseInt(lower.slice(0, firstColon), 16) : -1;
    if (!Number.isNaN(firstHextet) && firstHextet >= 0) {
      // fc00::/7 (ULA: fc00..fdff)
      if ((firstHextet & 0xfe00) === 0xfc00) return true;
      // fe80::/10 (link-local: fe80..febf)
      if ((firstHextet & 0xffc0) === 0xfe80) return true;
      // fec0::/10 (deprecated site-local: fec0..feff)
      if ((firstHextet & 0xffc0) === 0xfec0) return true;
      // ff00::/8 (multicast)
      if ((firstHextet & 0xff00) === 0xff00) return true;
    }
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
    return false;
  }

  return true;
}

export function validatePublicDomainInput(rawDomain: string): string {
  const domain = rawDomain.trim().toLowerCase().replace(/\.$/, "");
  if (!domain || domain.length > 253) {
    throw new AppError(400, "INVALID_DOMAIN", "Invalid domain hostname.");
  }
  if (net.isIP(domain) !== 0) {
    throw new AppError(400, "SSRF_BLOCKED", "IP literals are not permitted for favicon lookup.");
  }
  if (
    domain === "localhost" ||
    domain === "localhost.localdomain" ||
    domain.endsWith(".localhost") ||
    domain.endsWith(".localdomain") ||
    domain.endsWith(".local") ||
    domain.endsWith(".internal") ||
    domain.endsWith(".arpa")
  ) {
    throw new AppError(400, "SSRF_BLOCKED", "Local or internal domains are blocked.");
  }
  if (!HOSTNAME_RE.test(domain)) {
    throw new AppError(400, "INVALID_DOMAIN", "Domain must be a valid public hostname.");
  }
  return domain;
}

export interface FaviconResult {
  contentType: string;
  body: Buffer;
}

export interface FaviconAdapter {
  fetchFavicon(rawDomain: string): Promise<FaviconResult>;
}

async function readStreamWithLimit(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Buffer> {
  if (!body) {
    return Buffer.alloc(0);
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new AppError(413, "FAVICON_TOO_LARGE", "Favicon exceeds 256 KiB limit.");
        }
        chunks.push(Buffer.from(value));
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}

export function createFaviconAdapter(config: ServerConfig): FaviconAdapter {
  return {
    async fetchFavicon(rawDomain: string): Promise<FaviconResult> {
      const domain = validatePublicDomainInput(rawDomain);

      if (config.faviconMode === "mock") {
        return {
          contentType: "image/png",
          body: MOCK_PNG_FAVICON,
        };
      }

      const records = await lookup(domain, { all: true }).catch(() => []);
      if (records.length === 0) {
        throw new AppError(404, "FAVICON_NOT_FOUND", "Domain could not be resolved.");
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          throw new AppError(
            403,
            "SSRF_BLOCKED",
            "Target hostname resolves to a private or reserved IP address.",
          );
        }
      }

      const url = `https://${domain}/favicon.ico`;
      const res = await fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "VaultKey-Favicon-Proxy/1.0",
        },
        signal: AbortSignal.timeout(4000),
      });

      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return {
          contentType: "image/png",
          body: MOCK_PNG_FAVICON,
        };
      }

      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredLen = Number.parseInt(contentLengthHeader, 10);
        if (!Number.isNaN(declaredLen) && declaredLen > MAX_FAVICON_BYTES) {
          await res.body?.cancel().catch(() => {});
          throw new AppError(413, "FAVICON_TOO_LARGE", "Favicon exceeds 256 KiB limit.");
        }
      }

      const rawContentType = res.headers.get("content-type") ?? "";
      const mimeType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_FAVICON_MIME_TYPES.has(mimeType)) {
        await res.body?.cancel().catch(() => {});
        throw new AppError(
          415,
          "UNSUPPORTED_FAVICON_TYPE",
          "Favicon must be a supported raster image format.",
        );
      }

      const body = await readStreamWithLimit(res.body, MAX_FAVICON_BYTES);
      if (body.byteLength === 0) {
        return {
          contentType: "image/png",
          body: MOCK_PNG_FAVICON,
        };
      }

      return {
        contentType: mimeType,
        body,
      };
    },
  };
}
