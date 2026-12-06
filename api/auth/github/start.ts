import * as NodeCrypto from "node:crypto";
import {
  cookieHeader,
  desktopReturnUrl,
  DESKTOP_EXCHANGE_TTL_SECONDS,
  isPkceChallenge,
  readCookie,
  safeRedirectPath,
  SESSION_COOKIE,
  sessionSigningKey,
  signDesktopExchange,
  verifySession,
} from "../../_lib/session";

export const STATE_COOKIE = "dak_oauth";
const STATE_TTL_SECONDS = 10 * 60;

function html(message: string, status: number): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>DAK sign-in</title><body style="font-family:system-ui;padding:2rem"><h1>Sign-in is not available</h1><p>${message}</p><p><a href="/">Back to DAK</a></p>`,
    {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    },
  );
}

/**
 * GET /api/auth/github/start?redirect_url=/dashboard
 *
 * Sends the browser to GitHub with a one-time state and a PKCE challenge. Both
 * secrets travel back in a short-lived HttpOnly cookie, so nothing is stored
 * server-side and nothing is shared between visitors.
 *
 * Desktop/web clients may add `return_url`, `code_challenge` and
 * `desktop_state`: the flow then ends by redirecting to that allowlisted
 * client URL with a one-time exchange code instead of to an in-site page. If
 * this browser already holds a DAK session (signed in on the website), GitHub
 * is skipped entirely and the exchange code is issued straight away — that is
 * what makes the desktop sign-in sync with the website account.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId || !sessionSigningKey()) {
    return html(
      "GitHub sign-in has not been set up on this site yet. DAK itself works without an account.",
      503,
    );
  }
  const url = new URL(request.url);
  const key = sessionSigningKey() as Buffer;
  const clientReturn = desktopReturnUrl(url.searchParams.get("return_url"));
  const clientChallenge = url.searchParams.get("code_challenge") ?? "";
  const clientState = url.searchParams.get("desktop_state") ?? "";
  const desktop =
    clientReturn !== null &&
    isPkceChallenge(clientChallenge) &&
    clientState.length > 0 &&
    clientState.length <= 128
      ? { returnUrl: clientReturn, challenge: clientChallenge, state: clientState }
      : null;

  const toClient = (claims: { sub: string; email: string; name: string; image: string }) => {
    const code = signDesktopExchange(
      {
        ...claims,
        ch: desktop?.challenge ?? "",
        exp: Math.floor(Date.now() / 1000) + DESKTOP_EXCHANGE_TTL_SECONDS,
      },
      key,
    );
    const target = new URL(desktop?.returnUrl ?? "");
    target.searchParams.set("code", code);
    target.searchParams.set("state", desktop?.state ?? "");
    return new Response(null, {
      status: 302,
      headers: { Location: target.toString(), "Cache-Control": "no-store" },
    });
  };

  if (desktop !== null) {
    const existing = readCookie(request, SESSION_COOKIE);
    const claims = existing ? verifySession(existing, key) : null;
    if (claims) return toClient(claims);
  }

  const state = NodeCrypto.randomBytes(24).toString("base64url");
  const verifier = NodeCrypto.randomBytes(48).toString("base64url");
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  const redirect = safeRedirectPath(url.searchParams.get("redirect_url"));

  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", `${url.origin}/api/auth/github/callback`);
  authorize.searchParams.set("scope", "read:user user:email");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");

  const secure = url.protocol === "https:";
  const pending = Buffer.from(
    JSON.stringify({ state, verifier, redirect, ...(desktop ? { desktop } : {}) }),
  ).toString("base64url");
  return new Response(null, {
    status: 302,
    headers: {
      Location: authorize.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": cookieHeader(STATE_COOKIE, pending, {
        maxAge: STATE_TTL_SECONDS,
        secure,
        path: "/api/auth/github",
      }),
    },
  });
}

// Vercel's Node runtime dispatches /api files by named method exports.
export const GET = handler;
