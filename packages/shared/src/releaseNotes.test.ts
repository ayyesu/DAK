import { describe, expect, it } from "vite-plus/test";

import {
  readReleaseEntry,
  releaseNotesBetween,
  RELEASE_NOTES,
  validateReleaseNotes,
} from "./releaseNotes.ts";

describe("RELEASE_NOTES manifest", () => {
  it("is valid: unique versions, newest first, every entry readable", () => {
    expect(validateReleaseNotes(RELEASE_NOTES)).toEqual([]);
  });
});

describe("readReleaseEntry", () => {
  it("accepts a well-formed entry and normalizes a v-prefix", () => {
    expect(
      readReleaseEntry({
        version: "v1.2.3",
        highlights: [{ kind: "feature", title: "Hello", description: "World" }],
      }),
    ).toEqual({
      version: "1.2.3",
      highlights: [{ kind: "feature", title: "Hello", description: "World" }],
    });
  });

  it("refuses markup, unknown kinds, and oversized text instead of half-reading them", () => {
    const base = { version: "1.0.0", highlights: [{ kind: "fix", title: "Ok" }] };
    expect(
      readReleaseEntry({ ...base, highlights: [{ kind: "fix", title: "<b>x</b>" }] }),
    ).toBeUndefined();
    expect(
      readReleaseEntry({ ...base, highlights: [{ kind: "other", title: "Ok" }] }),
    ).toBeUndefined();
    expect(
      readReleaseEntry({ ...base, highlights: [{ kind: "fix", title: "x".repeat(121) }] }),
    ).toBeUndefined();
    expect(readReleaseEntry({ version: "1.0.0", highlights: [] })).toBeUndefined();
  });
});

describe("releaseNotesBetween", () => {
  it("returns only the entries in (current, target]", () => {
    expect(releaseNotesBetween("0.12.0", "0.13.0").map((entry) => entry.version)).toEqual([
      "0.13.0",
    ]);
    expect(releaseNotesBetween("0.11.0", "0.13.0").map((entry) => entry.version)).toEqual([
      "0.13.0",
      "0.12.0",
    ]);
    expect(releaseNotesBetween("0.13.0", "0.13.0")).toEqual([]);
    expect(releaseNotesBetween("0.13.0", "0.14.0")).toEqual([]);
  });
});

describe("validateReleaseNotes", () => {
  it("flags duplicates, wrong order, and malformed entries", () => {
    const entry = (version: string) => ({
      version,
      highlights: [{ kind: "fix", title: "Ok" }],
    });
    expect(validateReleaseNotes([entry("1.0.0"), entry("1.0.0")])).toContain(
      "duplicate version 1.0.0",
    );
    expect(validateReleaseNotes([entry("1.0.0"), entry("2.0.0")]).join(" ")).toContain(
      "newest-first",
    );
    expect(validateReleaseNotes([{ nope: true }])).toEqual(["entry 0 is malformed"]);
  });
});
