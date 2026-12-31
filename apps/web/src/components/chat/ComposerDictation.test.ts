import { describe, expect, it } from "vite-plus/test";

import {
  dictationInsertionPrefix,
  formatDictationElapsed,
  formatModelDownloadProgress,
  resolveDictationPack,
} from "./ComposerDictation";

const PACKS = {
  "en-es-it-pt": { languages: ["en", "es", "it", "pt"] },
  "zh": { languages: ["zh-Hans", "zh-Hant"] },
  "bg-sr-hr": { languages: ["bg", "sr", "sr_latn", "hr"] },
  "ku": { languages: ["ku-Kurmanji", "ku-Sorani"] },
  "hi-mr-ur": { languages: ["hi", "hi-Deva", "mr", "mr-Deva", "ur"] },
} as const;

describe("resolveDictationPack", () => {
  it("resolves a regional locale to its base-language pack entry", () => {
    expect(resolveDictationPack("en-US", PACKS)).toEqual({
      model: "en-es-it-pt",
      language: "en",
    });
    expect(resolveDictationPack("es_419", PACKS)).toEqual({
      model: "en-es-it-pt",
      language: "es",
    });
  });

  it("prefers an exact script match", () => {
    expect(resolveDictationPack("zh-Hant-TW", PACKS)).toEqual({ model: "zh", language: "zh-Hant" });
    expect(resolveDictationPack("zh-CN", PACKS)).toEqual({ model: "zh", language: "zh-Hans" });
    expect(resolveDictationPack("zh-TW", PACKS)).toEqual({ model: "zh", language: "zh-Hant" });
    expect(resolveDictationPack("zh-HK", PACKS)).toEqual({ model: "zh", language: "zh-Hant" });
    expect(resolveDictationPack("sr-Latn-RS", PACKS)).toEqual({
      model: "bg-sr-hr",
      language: "sr_latn",
    });
  });

  it("falls back to the first entry for a covered base language", () => {
    expect(resolveDictationPack("ku-TR", PACKS)).toEqual({ model: "ku", language: "ku-Kurmanji" });
    expect(resolveDictationPack("hi-IN", PACKS)).toEqual({ model: "hi-mr-ur", language: "hi" });
  });

  it("returns null for a locale no pack covers", () => {
    expect(resolveDictationPack("tl-PH", PACKS)).toBeNull();
  });
});

describe("dictationInsertionPrefix", () => {
  it("adds a space after a word character at a collapsed caret", () => {
    expect(dictationInsertionPrefix("fix the bug", { start: 11, end: 11 })).toBe(" ");
    expect(dictationInsertionPrefix("fix the bug.", { start: 12, end: 12 })).toBe(" ");
  });

  it("adds nothing at the start, after whitespace, or over a selection", () => {
    expect(dictationInsertionPrefix("", { start: 0, end: 0 })).toBe("");
    expect(dictationInsertionPrefix("fix ", { start: 4, end: 4 })).toBe("");
    expect(dictationInsertionPrefix("fix the bug", { start: 4, end: 11 })).toBe("");
  });
});

describe("formatDictationElapsed", () => {
  it("formats minutes and zero-padded seconds", () => {
    expect(formatDictationElapsed(0)).toBe("0:00");
    expect(formatDictationElapsed(42.9)).toBe("0:42");
    expect(formatDictationElapsed(725)).toBe("12:05");
  });
});

describe("formatModelDownloadProgress", () => {
  it("reports downloaded and total megabytes", () => {
    expect(formatModelDownloadProgress(5 * 1024 * 1024, 35 * 1024 * 1024)).toBe(
      "Downloading the speech model — 5 MB of 35 MB",
    );
  });

  it("returns null while the total is unknown", () => {
    expect(formatModelDownloadProgress(1024, 0)).toBeNull();
  });
});
