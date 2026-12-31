import { describe, expect, it } from "vite-plus/test";

import rawReleaseNotesManifest from "./release-notes.json" with { type: "json" };
import {
  mergeReleaseNotes,
  parseReleaseEntries,
  readReleaseEntry,
  releaseNotesBetween,
  RELEASE_NOTES,
  validateReleaseNotes,
} from "./releaseNotes.ts";

describe("release-notes.json manifest", () => {
  it("the raw shipped JSON is valid: unique versions, newest first, every entry readable", () => {
    // Validate the raw file, not the filtered RELEASE_NOTES export. The runtime
    // parser drops malformed entries, so validating only the filtered list let
    // over-long descriptions ship invisible to users while CI stayed green.
    expect(validateReleaseNotes(rawReleaseNotesManifest)).toEqual([]);
  });

  it("the bundled export keeps every raw entry", () => {
    expect(RELEASE_NOTES.map((entry) => entry.version)).toEqual(
      rawReleaseNotesManifest.map((entry) => entry.version),
    );
  });

  it("the filtered export is itself valid", () => {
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
    expect(releaseNotesBetween("0.13.0", "0.14.0").map((entry) => entry.version)).toEqual([
      "0.14.0",
    ]);
    expect(releaseNotesBetween("0.14.0", "0.15.0")).toEqual([]);
  });
});

describe("parseReleaseEntries + mergeReleaseNotes", () => {
  it("validates a remote payload and drops malformed entries", () => {
    const parsed = parseReleaseEntries([
      { version: "9.0.0", highlights: [{ kind: "feature", title: "New thing" }] },
      { version: "8.0.0", highlights: [{ kind: "nope", title: "Bad" }] },
      "junk",
    ]);
    expect(parsed.map((entry) => entry.version)).toEqual(["9.0.0"]);
    expect(parseReleaseEntries({ not: "an array" })).toEqual([]);
  });

  it("lets remote entries win per version and keeps newest-first order", () => {
    const remote = parseReleaseEntries([
      { version: "0.14.0", highlights: [{ kind: "feature", title: "Remote future" }] },
      { version: "0.13.0", highlights: [{ kind: "fix", title: "Remote override" }] },
    ]);
    const merged = mergeReleaseNotes(remote);
    expect(merged.map((entry) => entry.version)).toEqual([
      "0.20.4",
      "0.20.2",
      "0.20.1",
      "0.20.0",
      "0.19.3",
      "0.19.2",
      "0.19.1",
      "0.19.0",
      "0.18.0",
      "0.14.0",
      "0.13.0",
      "0.12.0",
    ]);
    expect(merged.find((entry) => entry.version === "0.13.0")?.highlights[0]?.title).toBe(
      "Remote override",
    );
    expect(releaseNotesBetween("0.13.0", "0.14.0", merged).map((e) => e.version)).toEqual([
      "0.14.0",
    ]);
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
