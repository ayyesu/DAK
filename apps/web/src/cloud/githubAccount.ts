import { sha256 } from "@noble/hashes/sha2";
import { useSyncExternalStore } from "react";

import { isElectron } from "../env";
import { ensureLocalApi } from "../localApi";
import { resolveAccountApiUrl } from "./publicConfig";

/**
 * The desktop/web account: a GitHub identity issued by the DAK website's
 * account API. Sign-in runs in the system browser through the website (so a
 * browser already signed in on the website skips GitHub entirely), and the
 * website hands back a one-time, PKCE-bound exchange code that this module
 * trades for the same dak1 session token the website itself uses. The token
 * is stored on this device only; clearing it signs this device out.
 */
export interface GithubAccountUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly image: string;
}

export interface StoredGithubAccount {
  readonly token: string;
  readonly user: GithubAccountUser;
}

const TOKEN_KEY = "dak.githubAccount.token";
const USER_KEY = "dak.githubAccount.user";
const PENDING_KEY = "dak.githubAccount.pending";
const PENDING_TTL_MS = 10 * 60 * 1000;

interface PendingGithubSignIn {
  readonly verifier: string;
  readonly state: string;
  readonly next: string;
  readonly createdAt: number;
}

const listeners = new Set<() => void>();
let cachedAccount: StoredGithubAccount | null | undefined;

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode, blocked cookies). The
    // in-memory cache below still carries the session for this run.
  }
}

function parseStoredAccount(): StoredGithubAccount | null {
  const token = readStorage(TOKEN_KEY);
  if (!token?.startsWith("dak1.")) return null;
  try {
    const raw = readStorage(USER_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as Partial<GithubAccountUser>;
    if (typeof user.id !== "string" || !user.id.startsWith("github:")) return null;
    return {
      token,
      user: {
        id: user.id,
        email: typeof user.email === "string" ? user.email : "",
        name: typeof user.name === "string" ? user.name : "",
        image: typeof user.image === "string" ? user.image : "",
      },
    };
  } catch {
    return null;
  }
}

export function readStoredGithubAccount(): StoredGithubAccount | null {
  cachedAccount ??= parseStoredAccount();
  return cachedAccount;
}

function emitGithubAccountChange(): void {
  cachedAccount = parseStoredAccount();
  for (const listener of listeners) listener();
}

function subscribeGithubAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

if (typeof window !== "undefined") {
  // Another tab signed in or out: pick the stored session up.
  window.addEventListener("storage", (event) => {
    if (event.key === TOKEN_KEY || event.key === USER_KEY) emitGithubAccountChange();
  });
}

/** Reactive view of this device's GitHub account session, if any. */
export function useGithubAccount(): StoredGithubAccount | null {
  return useSyncExternalStore(subscribeGithubAccount, readStoredGithubAccount, () => null);
}

export function storeGithubAccount(account: StoredGithubAccount): void {
  writeStorage(TOKEN_KEY, account.token);
  writeStorage(USER_KEY, JSON.stringify(account.user));
  emitGithubAccountChange();
}

export function clearGithubAccount(): void {
  writeStorage(TOKEN_KEY, null);
  writeStorage(USER_KEY, null);
  emitGithubAccountChange();
}

/** GitHub sign-in is available when this build points at an account API. */
export function hasGithubAccountConfig(): boolean {
  return resolveAccountApiUrl() !== null;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

/** The app-internal path (inside the hash on desktop) to come back to. */
export function currentRoutePath(): string {
  if (isElectron) {
    const hash = window.location.hash.slice(1);
    return hash.startsWith("/") ? hash : "/";
  }
  return `${window.location.pathname}${window.location.search}`;
}

function randomToken(byteCount: number): string {
  return base64Url(window.crypto.getRandomValues(new Uint8Array(byteCount)));
}

function readPending(): PendingGithubSignIn | null {
  try {
    const raw = readStorage(PENDING_KEY);
    if (!raw) return null;
    const pending = JSON.parse(raw) as Partial<PendingGithubSignIn>;
    if (
      typeof pending.verifier !== "string" ||
      typeof pending.state !== "string" ||
      Date.now() - (pending.createdAt ?? 0) > PENDING_TTL_MS
    ) {
      writeStorage(PENDING_KEY, null);
      return null;
    }
    return {
      verifier: pending.verifier,
      state: pending.state,
      next: typeof pending.next === "string" ? pending.next : "/",
      createdAt: pending.createdAt ?? 0,
    };
  } catch {
    return null;
  }
}

/**
 * Start GitHub sign-in in the system browser. When the browser already holds
 * a website session the website redirects straight back with an exchange
 * code; otherwise it goes through GitHub first. Either way the return route
 * (`/auth/github-return`, or the desktop deep link) completes the trade.
 */
export async function startGithubSignIn(options?: { readonly next?: string }): Promise<void> {
  const accountApiUrl = resolveAccountApiUrl();
  if (!accountApiUrl) {
    throw new Error("GitHub sign-in is not configured in this build.");
  }
  const verifier = randomToken(48);
  const challenge = base64Url(sha256(new TextEncoder().encode(verifier)));
  const state = randomToken(32);
  const next = options?.next ?? "/";
  writeStorage(
    PENDING_KEY,
    JSON.stringify({ verifier, state, next, createdAt: Date.now() } satisfies PendingGithubSignIn),
  );

  const returnUrl = isElectron
    ? `${window.location.protocol}//app/auth/callback`
    : `${window.location.origin}/auth/github-return`;
  const startUrl = new URL(`${accountApiUrl}/api/auth/github/start`);
  startUrl.searchParams.set("return_url", returnUrl);
  startUrl.searchParams.set("code_challenge", challenge);
  startUrl.searchParams.set("desktop_state", state);

  if (isElectron) {
    await ensureLocalApi().shell.openExternal(startUrl.toString());
    return;
  }
  const opened = window.open(startUrl.toString(), "_blank", "noopener,noreferrer");
  if (!opened) window.location.assign(startUrl.toString());
}

/**
 * Finish sign-in from the return route: verify the client state, trade the
 * exchange code for a session, and remember where the user was headed.
 */
export async function completeGithubSignIn(
  code: string,
  state: string,
): Promise<{ readonly user: GithubAccountUser; readonly next: string }> {
  const accountApiUrl = resolveAccountApiUrl();
  const pending = readPending();
  if (!accountApiUrl || !pending || pending.state !== state || !code) {
    writeStorage(PENDING_KEY, null);
    throw new Error("This sign-in link has expired. Start again from the app.");
  }
  const response = await fetch(`${accountApiUrl}/api/auth/desktop/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier: pending.verifier }),
  });
  writeStorage(PENDING_KEY, null);
  if (!response.ok) {
    throw new Error("GitHub sign-in could not be finished. Start again from the app.");
  }
  const body = (await response.json()) as {
    token: string;
    user: { id: string; email: string; name: string; image: string };
  };
  storeGithubAccount({ token: body.token, user: body.user });
  return { user: body.user, next: pending.next };
}

/** Re-read the profile from the account API; an expired session signs out. */
export async function refreshGithubAccount(): Promise<StoredGithubAccount | null> {
  const accountApiUrl = resolveAccountApiUrl();
  const account = readStoredGithubAccount();
  if (!accountApiUrl || !account) return account;
  try {
    const response = await fetch(`${accountApiUrl}/api/me`, {
      headers: { Authorization: `Bearer ${account.token}` },
      cache: "no-store",
    });
    if (response.status === 401) {
      clearGithubAccount();
      return null;
    }
    if (!response.ok) return account;
    const body = (await response.json()) as {
      user: { id: string; email: string; firstName: string; lastName: string; imageUrl: string };
    };
    const refreshed: StoredGithubAccount = {
      token: account.token,
      user: {
        id: body.user.id,
        email: body.user.email,
        name: `${body.user.firstName} ${body.user.lastName}`.trim(),
        image: body.user.imageUrl,
      },
    };
    storeGithubAccount(refreshed);
    return refreshed;
  } catch {
    return account;
  }
}

/**
 * Sign this device out. The session token is stateless, so clearing the
 * stored copy is the sign-out; the website cookie is a separate browser's.
 */
export function signOutGithubAccount(): void {
  clearGithubAccount();
}
