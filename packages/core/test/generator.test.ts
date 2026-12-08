import { describe, expect, it } from "vitest";
import {
  EFF_STYLE_WORDLIST,
  estimatePasswordStrength,
  generatePassphrase,
  generatePassword,
  generatePronounceablePassword,
  generateRandomPassword,
  randomInt,
} from "../src/index.js";

describe("Generator & Password Strength", () => {
  it("randomInt produces unbiased uniform integers via rejection sampling", () => {
    const counts = [0, 0, 0];
    const samples = 9000;
    for (let i = 0; i < samples; i++) {
      const r = randomInt(3);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(3);
      counts[r] = (counts[r] ?? 0) + 1;
    }
    // Expected 3000 per bucket; reject extreme bias (> +/- 15% would indicate broken modulo)
    for (const count of counts) {
      expect(count).toBeGreaterThan(2600);
      expect(count).toBeLessThan(3400);
    }
  });

  it("generates random passwords with exact length, enabled classes, and excludeAmbiguous", () => {
    for (let i = 0; i < 20; i++) {
      const pw = generateRandomPassword({
        length: 24,
        uppercase: true,
        lowercase: true,
        digits: true,
        symbols: true,
        excludeAmbiguous: true,
      });
      expect(pw).toHaveLength(24);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/[0-9]/.test(pw)).toBe(true);
      expect(/[!@#$%^&*()\-_=+[\]{};:,.<>?]/.test(pw)).toBe(true);
      expect(/[Il1O0o]/.test(pw)).toBe(false);
    }

    expect(() => generateRandomPassword({ length: 6 })).toThrow();
    expect(() =>
      generateRandomPassword({
        uppercase: false,
        lowercase: false,
        digits: false,
        symbols: false,
      }),
    ).toThrow();
  });

  it("provides a clean built-in EFF-style wordlist and generates passphrases", () => {
    expect(EFF_STYLE_WORDLIST.length).toBeGreaterThanOrEqual(1296);
    const unique = new Set(EFF_STYLE_WORDLIST);
    expect(unique.size).toBe(EFF_STYLE_WORDLIST.length);

    const phrase = generatePassphrase({
      wordCount: 6,
      separator: ".",
      capitalize: true,
      includeNumber: true,
    });
    const parts = phrase.split(".");
    expect(parts).toHaveLength(6);
    expect(parts.every((p) => /^[A-Z][a-z]+(\d+)?$/.test(p))).toBe(true);
    expect(/\d/.test(phrase)).toBe(true);
  });

  it("generates pronounceable passwords and dispatches via generatePassword", () => {
    const pron = generatePronounceablePassword({
      length: 14,
      capitalize: true,
      includeNumber: true,
    });
    expect(pron).toHaveLength(14);
    expect(/\d{2}$/.test(pron)).toBe(true);

    const viaDispatch = generatePassword({ mode: "passphrase", wordCount: 4 });
    expect(viaDispatch.split("-")).toHaveLength(4);
  });

  it("estimates password strength accurately with zxcvbn-ts", () => {
    const weak = estimatePasswordStrength("password123");
    expect(weak.score).toBeLessThanOrEqual(1);

    const userInputPenalty = estimatePasswordStrength("vaultkey2026", ["vaultkey"]);
    expect(userInputPenalty.score).toBeLessThanOrEqual(2);

    const strong = estimatePasswordStrength(
      generateRandomPassword({
        length: 24,
        uppercase: true,
        lowercase: true,
        digits: true,
        symbols: true,
      }),
    );
    expect(strong.score).toBe(4);
  });
});
