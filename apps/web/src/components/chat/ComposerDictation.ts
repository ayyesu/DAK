/** Pure helpers for composer dictation: language-pack resolution and text placement. */

export interface DictationPack {
  readonly languages: readonly string[];
}

export interface ResolvedDictationPack {
  readonly model: string;
  /** A language of the pack's `languages`, to recognise with. */
  readonly language: string;
}

function baseLanguage(locale: string): string {
  return locale.replaceAll("_", "-").split("-")[0]?.toLowerCase() ?? "";
}

/**
 * Picks the TinyASR language pack covering `locale`. Language tags in packs are
 * not all bare codes (`zh-Hans`, `sr_latn`, `ku-Kurmanji`), so matching is by
 * case-insensitive language tag first, then by primary subtag.
 */
export function resolveDictationPack(
  locale: string,
  packs: Readonly<Record<string, DictationPack>>,
): ResolvedDictationPack | null {
  const normalized = locale.replaceAll("_", "-");
  const lower = normalized.toLowerCase();
  const parts = normalized.split("-");
  const base = baseLanguage(normalized);
  let script = parts.find((part) => /^[A-Za-z]{4}$/.test(part))?.toLowerCase();
  // Region implies script when the tag omits it (zh-TW is Traditional).
  if (!script && base === "zh") {
    const region = parts
      .slice(1)
      .find((part) => /^[A-Za-z]{2}$/.test(part))
      ?.toUpperCase();
    if (region === "TW" || region === "HK" || region === "MO") script = "hant";
    else if (region === "CN" || region === "SG") script = "hans";
  }

  let baseMatch: ResolvedDictationPack | null = null;
  let scriptMatch: ResolvedDictationPack | null = null;
  for (const [model, pack] of Object.entries(packs)) {
    for (const language of pack.languages) {
      const tag = language.replaceAll("_", "-");
      if (tag.toLowerCase() === lower) {
        return { model, language };
      }
      if (baseLanguage(tag) !== base) continue;
      baseMatch ??= { model, language };
      // Prefer the pack entry carrying the locale's script (zh-Hant over zh-Hans).
      const tagScript = tag
        .split("-")
        .find((part) => /^[A-Za-z]{4}$/.test(part))
        ?.toLowerCase();
      if (script && tagScript === script) {
        scriptMatch = { model, language };
      }
    }
  }
  return scriptMatch ?? baseMatch;
}

/**
 * What to put before the first dictated words. A non-empty selection is
 * replaced outright; a collapsed caret after a word character gets one space,
 * mirroring the mobile controller's insertion spacing.
 */
export function dictationInsertionPrefix(
  prompt: string,
  selection: { readonly start: number; readonly end: number },
): string {
  if (selection.start !== selection.end) return "";
  const left = prompt[selection.start - 1];
  return left !== undefined && /[A-Za-z0-9.!?,:;)\]}'"]/.test(left) ? " " : "";
}

/** `0:42`, `12:05` — minutes are not padded so long recordings stay compact. */
export function formatDictationElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

/** Model-download status for the dictation banner; null while the total is unknown. */
export function formatModelDownloadProgress(loaded: number, total: number): string | null {
  if (total <= 0) return null;
  return `Downloading the speech model — ${formatMegabytes(loaded)} of ${formatMegabytes(total)}`;
}
