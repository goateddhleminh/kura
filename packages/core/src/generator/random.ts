import { EFF_STYLE_WORDLIST } from "./wordlist.js";

const UPPER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER_CHARS = "abcdefghijklmnopqrstuvwxyz";
const DIGIT_CHARS = "0123456789";
const SYMBOL_CHARS = "!@#$%^&*()-_=+[]{};:,.<>?";
const AMBIGUOUS_RE = /[Il1O0o]/g;

const CONSONANTS = "bcdfghjklmnpqrstvwxyz";
const VOWELS = "aeiou";
const CONSONANT_DIGRAPHS = [
  "ch",
  "sh",
  "th",
  "ph",
  "tr",
  "pr",
  "br",
  "cr",
  "dr",
  "fr",
  "gr",
  "st",
  "sp",
  "sk",
];

export interface RandomPasswordOptions {
  mode?: "random";
  length?: number; // 8..128, default 20
  uppercase?: boolean;
  lowercase?: boolean;
  digits?: boolean;
  symbols?: boolean;
  excludeAmbiguous?: boolean;
}

export interface PassphraseOptions {
  mode: "passphrase";
  wordCount?: number; // 3..12, default 5
  separator?: string; // default "-"
  capitalize?: boolean;
  includeNumber?: boolean;
  wordlist?: readonly string[];
}

export interface PronounceableOptions {
  mode: "pronounceable";
  length?: number; // 8..64, default 16
  capitalize?: boolean;
  includeNumber?: boolean;
}

export type PasswordGeneratorOptions =
  RandomPasswordOptions | PassphraseOptions | PronounceableOptions;

/**
 * Generates a cryptographically secure uniform random integer in [0, maxExclusive)
 * using 32-bit rejection sampling (zero modulo bias).
 */
export function randomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x1_0000_0000) {
    throw new RangeError(`maxExclusive must be an integer in [1, 2^32], got ${maxExclusive}`);
  }
  if (maxExclusive === 1) {
    return 0;
  }

  const range = 0x1_0000_0000;
  const limit = Math.floor(range / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);

  while (true) {
    globalThis.crypto.getRandomValues(buf);
    const val = buf[0] ?? 0;
    if (val < limit) {
      return val % maxExclusive;
    }
  }
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = items[i];
    items[i] = items[j] as T;
    items[j] = tmp as T;
  }
  return items;
}

function pickChar(alphabet: string): string {
  const idx = randomInt(alphabet.length);
  return alphabet.charAt(idx);
}

export function generateRandomPassword(options: RandomPasswordOptions = {}): string {
  const length = options.length ?? 20;
  if (!Number.isInteger(length) || length < 8 || length > 128) {
    throw new RangeError(`Random password length must be between 8 and 128, got ${length}`);
  }

  const useUpper = options.uppercase ?? true;
  const useLower = options.lowercase ?? true;
  const useDigits = options.digits ?? true;
  const useSymbols = options.symbols ?? true;
  const excludeAmbiguous = options.excludeAmbiguous ?? false;

  const filterSet = (chars: string): string =>
    excludeAmbiguous ? chars.replace(AMBIGUOUS_RE, "") : chars;

  const pools: string[] = [];
  if (useUpper) pools.push(filterSet(UPPER_CHARS));
  if (useLower) pools.push(filterSet(LOWER_CHARS));
  if (useDigits) pools.push(filterSet(DIGIT_CHARS));
  if (useSymbols) pools.push(filterSet(SYMBOL_CHARS));

  const nonEmptyPools = pools.filter((p) => p.length > 0);
  if (nonEmptyPools.length === 0) {
    throw new Error("At least one character class must be enabled");
  }

  const combined = nonEmptyPools.join("");
  const chars: string[] = [];

  // Guarantee at least one character from each enabled class
  for (const pool of nonEmptyPools) {
    if (chars.length < length) {
      chars.push(pickChar(pool));
    }
  }

  while (chars.length < length) {
    chars.push(pickChar(combined));
  }

  return shuffleInPlace(chars).join("");
}

export function generatePassphrase(options: Omit<PassphraseOptions, "mode"> = {}): string {
  const wordCount = options.wordCount ?? 5;
  if (!Number.isInteger(wordCount) || wordCount < 3 || wordCount > 12) {
    throw new RangeError(`Passphrase wordCount must be between 3 and 12, got ${wordCount}`);
  }

  const separator = options.separator ?? "-";
  const capitalize = options.capitalize ?? false;
  const includeNumber = options.includeNumber ?? false;
  const wordlist = options.wordlist ?? EFF_STYLE_WORDLIST;

  if (wordlist.length < 2) {
    throw new Error("Wordlist must contain at least 2 words");
  }

  const words: string[] = [];
  for (let i = 0; i < wordCount; i++) {
    let word = wordlist[randomInt(wordlist.length)] ?? "";
    if (capitalize && word.length > 0) {
      word = word.charAt(0).toUpperCase() + word.slice(1);
    }
    words.push(word);
  }

  if (includeNumber) {
    const targetIdx = randomInt(words.length);
    const num = randomInt(100);
    words[targetIdx] = `${words[targetIdx]}${num}`;
  }

  return words.join(separator);
}

export function generatePronounceablePassword(
  options: Omit<PronounceableOptions, "mode"> = {},
): string {
  const length = options.length ?? 16;
  if (!Number.isInteger(length) || length < 8 || length > 64) {
    throw new RangeError(`Pronounceable password length must be between 8 and 64, got ${length}`);
  }

  const capitalize = options.capitalize ?? true;
  const includeNumber = options.includeNumber ?? true;
  const suffixLen = includeNumber ? 2 : 0;
  const bodyLength = length - suffixLen;

  let out = "";
  let expectVowel = randomInt(2) === 0;

  while (out.length < bodyLength) {
    let chunk: string;
    if (expectVowel) {
      chunk = pickChar(VOWELS);
    } else if (bodyLength - out.length >= 3 && randomInt(4) === 0) {
      chunk = CONSONANT_DIGRAPHS[randomInt(CONSONANT_DIGRAPHS.length)] ?? "tr";
    } else {
      chunk = pickChar(CONSONANTS);
    }

    if (out.length + chunk.length > bodyLength) {
      chunk = chunk.slice(0, bodyLength - out.length);
    }
    out += chunk;
    expectVowel = !expectVowel;
  }

  if (capitalize && out.length > 0) {
    // Capitalize first char and optionally a mid-word syllable start
    const chars = out.split("");
    chars[0] = (chars[0] ?? "").toUpperCase();
    if (chars.length >= 8) {
      const mid = 3 + randomInt(chars.length - 5);
      chars[mid] = (chars[mid] ?? "").toUpperCase();
    }
    out = chars.join("");
  }

  if (includeNumber) {
    const d1 = randomInt(10);
    const d2 = randomInt(10);
    out += `${d1}${d2}`;
  }

  return out;
}

export function generatePassword(options: PasswordGeneratorOptions = {}): string {
  if (options.mode === "passphrase") {
    return generatePassphrase(options);
  }
  if (options.mode === "pronounceable") {
    return generatePronounceablePassword(options);
  }
  return generateRandomPassword(options);
}
