import type { ServerConfig } from "../config.js";
import { AppError } from "../middleware/error-handler.js";

const HIBP_PREFIX_RE = /^[0-9A-Fa-f]{5}$/;

// Synthetic mock HIBP suffixes for deterministic tests (never real user passwords)
const MOCK_HIBP_RANGE: Record<string, string> = {
  "5BAA6": [
    "1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493", // SHA1("password")
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:12",
  ].join("\r\n"),
  "7C4A8": [
    "D09CA3762AF61E59520943DC26494F8941B:987654", // SHA1("123456")
  ].join("\r\n"),
};

export interface HibpAdapter {
  queryPrefix(prefix: string): Promise<string>;
}

export function createHibpAdapter(config: ServerConfig): HibpAdapter {
  return {
    async queryPrefix(prefix: string): Promise<string> {
      if (!HIBP_PREFIX_RE.test(prefix)) {
        throw new AppError(400, "INVALID_HIBP_PREFIX", "HIBP prefix must be exactly 5 hex chars.");
      }
      const normalized = prefix.toUpperCase();

      if (config.hibpMode === "mock") {
        return (
          MOCK_HIBP_RANGE[normalized] ??
          "00000000000000000000000000000000000:0\r\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0"
        );
      }

      const response = await fetch(`https://api.pwnedpasswords.com/range/${normalized}`, {
        method: "GET",
        headers: {
          "User-Agent": "VaultKey-ZeroKnowledge-Client-Proxy/1.0",
          "Add-Padding": "true",
        },
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        throw new AppError(502, "HIBP_UPSTREAM_ERROR", "Unable to query HIBP k-anonymity service.");
      }

      return response.text();
    },
  };
}
