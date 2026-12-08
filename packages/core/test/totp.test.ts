import { describe, expect, it } from "vitest";
import {
  encodeBase32,
  generateHotp,
  generateTotp,
  parseOtpAuthUri,
  serializeOtpAuthUri,
  utf8ToBytes,
} from "../src/index.js";

describe("TOTP & HOTP — RFC 4226 / RFC 6238 vectors & otpauth URI", () => {
  it("matches RFC 4226 Appendix D HOTP test vectors (SHA-1, 6 digits)", async () => {
    const secret = utf8ToBytes("12345678901234567890");
    const expected = [
      "755224",
      "287082",
      "359152",
      "969429",
      "338314",
      "254676",
      "287922",
      "162583",
      "399871",
      "520489",
    ];

    for (let counter = 0; counter < expected.length; counter++) {
      const code = await generateHotp(secret, counter, { algorithm: "SHA-1", digits: 6 });
      expect(code).toBe(expected[counter]);
    }
  });

  it("matches RFC 6238 Appendix B official TOTP test vectors (SHA-1, SHA-256, SHA-512)", async () => {
    const secretSha1 = encodeBase32(utf8ToBytes("12345678901234567890"));
    const secretSha256 = encodeBase32(utf8ToBytes("12345678901234567890123456789012"));
    const secretSha512 = encodeBase32(
      utf8ToBytes("1234567890123456789012345678901234567890123456789012345678901234"),
    );

    const vectors: Array<{
      timeSec: number;
      sha1: string;
      sha256: string;
      sha512: string;
    }> = [
      { timeSec: 59, sha1: "94287082", sha256: "46119246", sha512: "90693936" },
      { timeSec: 1111111109, sha1: "07081804", sha256: "68084774", sha512: "25091201" },
      { timeSec: 1111111111, sha1: "14050471", sha256: "67062674", sha512: "99943326" },
      { timeSec: 1234567890, sha1: "89005924", sha256: "91819424", sha512: "93441116" },
      { timeSec: 2000000000, sha1: "69279037", sha256: "90698825", sha512: "38618901" },
      { timeSec: 20000000000, sha1: "65353130", sha256: "77737706", sha512: "47863826" },
    ];

    for (const v of vectors) {
      const ms = v.timeSec * 1000;
      const r1 = await generateTotp(
        { secret: secretSha1, algorithm: "SHA-1", digits: 8, period: 30 },
        ms,
      );
      const r2 = await generateTotp(
        { secret: secretSha256, algorithm: "SHA-256", digits: 8, period: 30 },
        ms,
      );
      const r5 = await generateTotp(
        { secret: secretSha512, algorithm: "SHA-512", digits: 8, period: 30 },
        ms,
      );
      expect(r1.code).toBe(v.sha1);
      expect(r2.code).toBe(v.sha256);
      expect(r5.code).toBe(v.sha512);
    }
  });

  it("parses and serializes otpauth://totp/ URIs and computes remaining seconds", async () => {
    const uri =
      "otpauth://totp/VaultKey:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=VaultKey&algorithm=SHA256&digits=6&period=30";
    const parsed = parseOtpAuthUri(uri);
    expect(parsed).toEqual({
      secret: "JBSWY3DPEHPK3PXP",
      issuer: "VaultKey",
      accountName: "alice@example.com",
      algorithm: "SHA-256",
      digits: 6,
      period: 30,
    });

    const roundtrip = serializeOtpAuthUri(parsed);
    expect(parseOtpAuthUri(roundtrip)).toEqual(parsed);

    const res = await generateTotp(uri, 59_000);
    expect(res.code).toMatch(/^\d{6}$/);
    expect(res.period).toBe(30);
    expect(res.remainingSeconds).toBe(1);
    expect(res.counter).toBe(1);
  });
});
