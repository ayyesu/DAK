import * as NodeCrypto from "node:crypto";

/**
 * First-party sign-in sessions (GitHub). Free to run: no auth vendor, no custom
 * domain. A session is a signed token, `dak1.<payload>.<signature>`, kept in an
 * HttpOnly cookie for the website and sent as a bearer token by other clients.
 * Clerk tokens never start with `dak1.`, so the two can share one header.
 */

export const SESSION_COOKIE = "dak_session";
export const SESSION_PREFIX = "dak1";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface SessionClaims {
  /** Stable user id, `github:<numeric id>`. Stored in the users table's id column. */
  sub: string;
  email: string;
  name: string;
  image: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

/**
 * The signing key is derived from the GitHub client secret, so the owner has one
 * fewer secret to create. `DAK_SESSION_SECRET` overrides it when set. Rotating
 * either signs everyone out, which is the intended emergency lever.
 */
export function sessionSigningKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const root = env.DAK_SESSION_SECRET || env.GITHUB_CLIENT_SECRET;
  if (!root) return null;
  return Buffer.from(NodeCrypto.hkdfSync("sha256", root, "dak-session-v1", "signing", 32));
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function signature(payload: string, key: Buffer): string {
  return NodeCrypto.createHmac("sha256", key)
    .update(`${SESSION_PREFIX}.${payload}`)
    .digest("base64url");
}

export function signSession(claims: SessionClaims, key: Buffer): string {
  const payload = b64(JSON.stringify(claims));
  return `${SESSION_PREFIX}.${payload}.${signature(payload, key)}`;
}

export function looksLikeSession(token: string): boolean {
  return token.startsWith(`${SESSION_PREFIX}.`);
}

export function verifySession(
  token: string,
  key: Buffer,
  nowSeconds = Math.floor(Date.now() / 1000),
): SessionClaims | null {
  const [prefix, payload, sig, extra] = token.split(".");
  if (prefix !== SESSION_PREFIX || !payload || !sig || extra !== undefined) return null;
  const expected = Buffer.from(signature(payload, key));
  const presented = Buffer.from(sig);
  if (expected.length !== presented.length || !NodeCrypto.timingSafeEqual(expected, presented))
    return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionClaims;
    if (typeof claims.sub !== "string" || !claims.sub.startsWith("github:")) return null;
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return null;
    return {
      sub: claims.sub,
      email: typeof claims.email === "string" ? claims.email : "",
      name: typeof claims.name === "string" ? claims.name : "",
      image: typeof claims.image === "string" ? claims.image : "",
      exp: claims.exp,
    };
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

export function cookieHeader(
  name: string,
  value: string,
  options: { maxAge: number; secure: boolean; path?: string },
): string {
  return [
    `${name}=${value}`,
    `Path=${options.path ?? "/"}`,
    `Max-Age=${options.maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(options.secure ? ["Secure"] : []),
  ].join("; ");
}

/** Only same-origin paths may be post-sign-in destinations; anything else falls back. */
export function safeRedirectPath(
  value: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(value, "https://dak.local");
    return url.origin === "https://dak.local"
      ? `${url.pathname}${url.search}${url.hash}`
      : fallback;
  } catch {
    return fallback;
  }
}
