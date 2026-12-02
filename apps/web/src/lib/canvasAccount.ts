// FILE: canvasAccount.ts
// Purpose: Pure account identity helpers used by canvas surfaces — avatar initial, display
//          name derivation, handle validation, and public profile URLs.
// Layer: Web account identity logic (no I/O, no gating).

type AccountIdentity = {
  readonly name: string;
  readonly profile?: { readonly displayName?: string | null } | null;
};

type ShareableProfile = {
  readonly handle: string;
  readonly public: boolean;
};

/** Strips the visual @-prefix and anything a handle can never contain. */
export function sanitizeHandleInput(value: string): string {
  return value
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 30);
}

/** 3–30 chars, lowercase alphanumeric + hyphens, alphanumeric at both ends. */
const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

/** The live format check for the onboarding handle field. Returns a message, or null when valid. */
export function handleFormatError(handle: string): string | null {
  if (handle.length === 0) return "Pick a handle.";
  if (HANDLE_PATTERN.test(handle)) return null;
  if (handle.length < 3) return "Handles need at least 3 characters.";
  return "Use lowercase letters, numbers, and hyphens; start and end with a letter or number.";
}

/** First grapheme of the display name, uppercased — the avatar fallback glyph. */
export function accountInitial(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toUpperCase() : "?";
}

/** First name only; the sidebar footer row has one line to spend. */
export function accountFirstName(me: AccountIdentity): string {
  const display = me.profile?.displayName ?? me.name;
  return display.trim().split(/\s+/)[0] ?? display;
}

/** Override at build time for another public profile deployment. */
export function publicProfileUrl(handle: string): string {
  const override = (import.meta.env as unknown as Record<string, string | undefined>)
    .VITE_PROFILES_PUBLIC_ORIGIN;
  return new URL(`/@${encodeURIComponent(handle)}`, override || "https://dak.codes").href;
}

/** Schemeless form for inline copy ("dak.codes/@ada"). */
export function publicProfileDisplayUrl(handle: string): string {
  return publicProfileUrl(handle).replace(/^https?:\/\//, "");
}

/**
 * The URL worth opening or sharing only when publication and current page
 * availability are both confirmed by the account service.
 */
export function profileShareUrl(
  profile: Pick<ShareableProfile, "handle" | "public"> | null | undefined,
  publicProfileAvailable: boolean | undefined,
): string | null {
  return profile?.public === true && publicProfileAvailable === true
    ? publicProfileUrl(profile.handle)
    : null;
}
