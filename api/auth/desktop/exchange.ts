import * as NodeCrypto from "node:crypto";
import {
  SESSION_TTL_SECONDS,
  sessionSigningKey,
  signSession,
  verifyDesktopExchange,
} from "../../_lib/session";

/**
 * The desktop app (dak://app), local web dev, the deployed website, and the
 * hosted web app may trade an exchange code here. Everything else gets no
 * CORS grant. Mirrors the allowlist in ../../account-mcp, plus the desktop
 * deep-link origin.
 */
function allowedOrigin(origin: string | null): string | null {
  if (origin === null) return null;
  if (
    origin === "null" ||
    origin === "dak://app" ||
    origin === "dak-dev://app" ||
    origin === "https://dak-code.vercel.app" ||
    origin === "https://app.dak.codes" ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/u.test(origin)
  ) {
    return origin;
  }
  return null;
}

function corsHeaders(request: Request): Record<string, string> {
  const allowed = allowedOrigin(request.headers.get("origin"));
  if (allowed === null) return {};
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function json(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
    },
  });
}

/**
 * POST /api/auth/desktop/exchange  { code, verifier }
 *
 * Trades the one-time code from the GitHub sign-in redirect for a normal DAK
 * session. The code is signed and bound to the caller's PKCE challenge, so it
 * is only redeemable by the client instance that started sign-in, within its
 * five-minute life. The returned session is the same dak1 token the website
 * uses, so the desktop account and the website account are one identity.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "POST") return json(request, { error: "method_not_allowed" }, 405);

  const key = sessionSigningKey();
  if (!key) return json(request, { error: "auth_not_configured" }, 503);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "invalid_exchange" }, 401);
  }
  const { code, verifier } = (body ?? {}) as { code?: unknown; verifier?: unknown };
  if (typeof code !== "string" || typeof verifier !== "string") {
    return json(request, { error: "invalid_exchange" }, 401);
  }

  const claims = verifyDesktopExchange(code, key);
  if (!claims) return json(request, { error: "invalid_exchange" }, 401);

  const presented = Buffer.from(
    NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
  );
  const expected = Buffer.from(claims.ch);
  if (presented.length !== expected.length || !NodeCrypto.timingSafeEqual(presented, expected)) {
    return json(request, { error: "invalid_exchange" }, 401);
  }

  const session = signSession(
    {
      sub: claims.sub,
      email: claims.email,
      name: claims.name,
      image: claims.image,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    },
    key,
  );
  return json(request, {
    token: session,
    user: { id: claims.sub, email: claims.email, name: claims.name, image: claims.image },
  });
}

// Vercel's Node runtime dispatches /api files by named method exports.
export const POST = handler;
export const OPTIONS = handler;
