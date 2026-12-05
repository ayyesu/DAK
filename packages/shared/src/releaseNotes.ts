// Purpose: The structured release notes the update modal shows before the
// user installs a new DAK version. This manifest is the canonical "what's new"
// source: release authors (human or agent) add one entry per release here, and
// `releaseNotes.test.ts` enforces its shape in CI — newest-first unique versions,
// whitelisted kinds, bounded plain-text strings — so a malformed entry fails the
// build instead of embarrassing the modal. Clients fall back to the updater's own
// release-note strings, then to a generic message, when no entry covers a version.

import manifest from "./release-notes.json" with { type: "json" };

export type ReleaseNoteKind = "feature" | "improvement" | "fix";

export interface ReleaseNoteItem {
  readonly kind: ReleaseNoteKind;
  readonly title: string;
  readonly description?: string;
}

export interface ReleaseEntry {
  readonly version: string;
  readonly highlights: ReadonlyArray<ReleaseNoteItem>;
}

const MAX_ENTRIES = 500;
const MAX_ITEMS_PER_ENTRY = 12;
const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_VERSION_LENGTH = 64;

const KINDS: ReadonlyArray<ReleaseNoteKind> = ["feature", "improvement", "fix"];

/** Plain text only: no markup, no control characters, collapsed whitespace. */
function plainText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length === 0 || text.length > maxLength) return undefined;
  if (/[<>\u0000-\u001f\u007f]/.test(text)) return undefined;
  return text;
}

function readItem(value: unknown): ReleaseNoteItem | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, title, description } = value as Record<string, unknown>;
  if (!KINDS.includes(kind as ReleaseNoteKind)) return undefined;
  const cleanTitle = plainText(title, MAX_TITLE_LENGTH);
  if (cleanTitle === undefined) return undefined;
  const cleanDescription =
    description === undefined ? undefined : plainText(description, MAX_DESCRIPTION_LENGTH);
  if (description !== undefined && cleanDescription === undefined) return undefined;
  return {
    kind: kind as ReleaseNoteKind,
    title: cleanTitle,
    ...(cleanDescription === undefined ? {} : { description: cleanDescription }),
  };
}

/** Reads one manifest entry, or undefined when it does not meet the shape above. */
export function readReleaseEntry(value: unknown): ReleaseEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { version, highlights } = value as Record<string, unknown>;
  const cleanVersion = plainText(version, MAX_VERSION_LENGTH)?.replace(/^v/, "");
  if (cleanVersion === undefined || !Array.isArray(highlights)) return undefined;
  if (highlights.length === 0 || highlights.length > MAX_ITEMS_PER_ENTRY) return undefined;
  const items = highlights.flatMap((item) => {
    const read = readItem(item);
    return read === undefined ? [] : [read];
  });
  // A partially-read entry is a malformed entry: refuse it whole so the fallback
  // path (updater strings or generic copy) handles the version instead.
  if (items.length !== highlights.length) return undefined;
  return { version: cleanVersion, highlights: items };
}

/**
 * The bundled manifest (`release-notes.json`, newest first; add new releases at the
 * top). This JSON is also fetched at runtime from `main` by the update modal — a
 * bundled copy alone can never describe the version being updated *to*, since it was
 * built before that release existed. Invalid entries are dropped here; CI tests
 * validate the JSON itself.
 */
export const RELEASE_NOTES: ReadonlyArray<ReleaseEntry> = (
  manifest as ReadonlyArray<unknown>
).flatMap((entry) => {
  const read = readReleaseEntry(entry);
  return read === undefined ? [] : [read];
});

/** Validates an untrusted manifest payload (remote fetch or cache) into entries. */
export function parseReleaseEntries(payload: unknown): ReadonlyArray<ReleaseEntry> {
  if (!Array.isArray(payload) || payload.length > MAX_ENTRIES) return [];
  return payload.flatMap((entry) => {
    const read = readReleaseEntry(entry);
    return read === undefined ? [] : [read];
  });
}

/**
 * Remote entries win per version over the bundled seed; the result is newest-first.
 * The remote manifest is what lets an installed app describe the version it is
 * about to install, which its own bundle cannot know yet.
 */
export function mergeReleaseNotes(
  remote: ReadonlyArray<ReleaseEntry>,
  bundled: ReadonlyArray<ReleaseEntry> = RELEASE_NOTES,
): ReadonlyArray<ReleaseEntry> {
  const byVersion = new Map<string, ReleaseEntry>();
  for (const entry of bundled)
    if (!byVersion.has(entry.version)) byVersion.set(entry.version, entry);
  for (const entry of remote) byVersion.set(entry.version, entry);
  return [...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version));
}

function versionCore(version: string): ReadonlyArray<number> {
  return version
    .replace(/^v/, "")
    .split("-")[0]!
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersions(left: string, right: string): number {
  const a = versionCore(left);
  const b = versionCore(right);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Manifest entries newer than `currentVersion` up to and including `targetVersion`,
 * newest first. Empty when the manifest has nothing for that span (older releases,
 * nightly-only spans) — callers fall back gracefully.
 */
export function releaseNotesBetween(
  currentVersion: string,
  targetVersion: string,
  entries: ReadonlyArray<ReleaseEntry> = RELEASE_NOTES,
): ReadonlyArray<ReleaseEntry> {
  return entries.filter(
    (entry) =>
      compareVersions(entry.version, currentVersion) > 0 &&
      compareVersions(entry.version, targetVersion) <= 0,
  );
}

/**
 * Validates a manifest the way CI does: unique versions in strictly descending
 * order, every entry readable. Returns human-readable problems (empty when valid).
 * Exported for tests and release tooling; the modal itself only reads.
 */
export function validateReleaseNotes(entries: ReadonlyArray<unknown>): ReadonlyArray<string> {
  const problems: string[] = [];
  if (entries.length > MAX_ENTRIES) problems.push(`manifest has more than ${MAX_ENTRIES} entries`);
  const seen = new Set<string>();
  let previous: string | undefined;
  entries.forEach((entry, index) => {
    const read = readReleaseEntry(entry);
    if (read === undefined) {
      problems.push(`entry ${index} is malformed`);
      return;
    }
    if (seen.has(read.version)) problems.push(`duplicate version ${read.version}`);
    seen.add(read.version);
    if (previous !== undefined && compareVersions(previous, read.version) <= 0)
      problems.push(`entries must be newest-first (${previous} before ${read.version})`);
    previous = read.version;
  });
  return problems;
}
