import { Options, ZxcvbnFactory, type Score } from "@zxcvbn-ts/core";
import * as zxcvbnCommonPackage from "@zxcvbn-ts/language-common";
import * as zxcvbnEnPackage from "@zxcvbn-ts/language-en";

const zxcvbnOptions = new Options({
  translations: zxcvbnEnPackage.translations,
  graphs: zxcvbnCommonPackage.adjacencyGraphs,
  dictionary: {
    ...zxcvbnCommonPackage.dictionary,
    ...zxcvbnEnPackage.dictionary,
  },
});

const zxcvbnInstance = new ZxcvbnFactory(zxcvbnOptions);

export interface PasswordStrengthResult {
  score: Score;
  guesses: number;
  guessesLog10: number;
  crackTimeOfflineFast: string;
  crackTimeOfflineSlow: string;
  crackTimeOnline: string;
  warning: string | null;
  suggestions: string[];
}

export function estimatePasswordStrength(
  password: string,
  userInputs: string[] = [],
): PasswordStrengthResult {
  if (password.length === 0) {
    return {
      score: 0,
      guesses: 0,
      guessesLog10: 0,
      crackTimeOfflineFast: "instant",
      crackTimeOfflineSlow: "instant",
      crackTimeOnline: "instant",
      warning: null,
      suggestions: ["Enter a password"],
    };
  }

  const result = zxcvbnInstance.check(password, userInputs);
  return {
    score: result.score,
    guesses: result.guesses,
    guessesLog10: result.guessesLog10,
    crackTimeOfflineFast: result.crackTimes.offlineFastHashingXPerSecond.display,
    crackTimeOfflineSlow: result.crackTimes.offlineSlowHashingXPerSecond.display,
    crackTimeOnline: result.crackTimes.onlineNoThrottlingXPerSecond.display,
    warning: result.feedback.warning ?? null,
    suggestions: result.feedback.suggestions,
  };
}
