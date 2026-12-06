import { verifyToken } from "@clerk/backend";
import {
  looksLikeSession,
  readCookie,
  SESSION_COOKIE,
  sessionSigningKey,
  verifySession,
} from "./session.js";

export interface AuthenticatedUser {
  /** `github:<id>` for first-party sessions, a Clerk user id otherwise. */
  id: string;
  provider: "github" | "clerk";
  /** Present for first-party sessions, which carry the profile. */
  profile?: { email: string; name: string; image: string };
}

/** True when at least one sign-in provider is configured on the server. */
export function authConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.CLERK_SECRET_KEY || sessionSigningKey(env));
}

/**
 * Who is calling. Accepts a first-party session (cookie or bearer) or a Clerk
 * session token (bearer). A cookie only counts for same-origin requests, so a
 * page on another site cannot ride the cookie into a state-changing call.
 */
export async function authenticate(request: Request): Promise<AuthenticatedUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  const key = sessionSigningKey();

  const fromSession = (token: string): AuthenticatedUser | null => {
    if (!key) return null;
    const claims = verifySession(token, key);
    return claims
      ? {
          id: claims.sub,
          provider: "github",
          profile: { email: claims.email, name: claims.name, image: claims.image },
        }
      : null;
  };

  if (bearer) {
    if (looksLikeSession(bearer)) return fromSession(bearer);
    const secretKey = process.env.CLERK_SECRET_KEY;
    if (!secretKey) return null;
    try {
      const claims = await verifyToken(bearer, { secretKey });
      return claims.sub ? { id: claims.sub, provider: "clerk" } : null;
    } catch {
      return null;
    }
  }

  const cookie = readCookie(request, SESSION_COOKIE);
  if (!cookie) return null;
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("origin");
    if (origin === null || origin !== new URL(request.url).origin) return null;
  }
  return fromSession(cookie);
}
