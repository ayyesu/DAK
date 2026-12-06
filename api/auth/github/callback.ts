import * as NodeCrypto from "node:crypto";
import { upsertUser } from "../../_lib/users";
import {
  cookieHeader,
  desktopReturnUrl,
  DESKTOP_EXCHANGE_TTL_SECONDS,
  isPkceChallenge,
  readCookie,
  safeRedirectPath,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  sessionSigningKey,
  signDesktopExchange,
  signSession,
} from "../../_lib/session";
import { STATE_COOKIE } from "./start";

function fail(message: string, status = 400): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>DAK sign-in</title><body style="font-family:system-ui;padding:2rem"><h1>Sign-in could not be finished</h1><p>${message}</p><p><a href="/sign-in">Try again</a></p>`,
    {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    },
  );
}

const equal = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && NodeCrypto.timingSafeEqual(left, right);
};

interface GithubUser {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}

const githubHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "dak-website",
});

/**
 * GET /api/auth/github/callback
 *
 * Checks state and PKCE, trades the code for a GitHub token, reads the profile
 * once, then drops the GitHub token: DAK keeps only a signed session and never
 * gets to act on the user's GitHub account.
 */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  const key = sessionSigningKey();
  if (!clientId || !clientSecret || !key) return fail("GitHub sign-in is not set up.", 503);

  const url = new URL(request.url);
  const secure = url.protocol === "https:";
  const clearState = cookieHeader(STATE_COOKIE, "", {
    maxAge: 0,
    secure,
    path: "/api/auth/github",
  });
  const respond = (response: Response) => {
    response.headers.append("Set-Cookie", clearState);
    return response;
  };

  if (url.searchParams.get("error")) return respond(fail("Sign-in was cancelled."));
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const rawPending = readCookie(request, STATE_COOKIE);
  let pending: {
    state: string;
    verifier: string;
    redirect: string;
    desktop?: { returnUrl: string; challenge: string; state: string };
  };
  try {
    pending = JSON.parse(Buffer.from(rawPending ?? "", "base64url").toString("utf8"));
  } catch {
    return respond(fail("This sign-in link has expired. Start again."));
  }
  if (!code || !state || typeof pending?.state !== "string" || !equal(state, pending.state)) {
    return respond(fail("This sign-in link has expired. Start again."));
  }

  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${url.origin}/api/auth/github/callback`,
        code_verifier: pending.verifier,
      }),
    });
    const tokens = (await tokenResponse.json()) as { access_token?: string };
    if (!tokenResponse.ok || !tokens.access_token) {
      return respond(fail("GitHub did not accept the sign-in. Start again."));
    }

    const userResponse = await fetch("https://api.github.com/user", {
      headers: githubHeaders(tokens.access_token),
    });
    if (!userResponse.ok) return respond(fail("Could not read your GitHub profile.", 502));
    const user = (await userResponse.json()) as GithubUser;

    let email = user.email ?? "";
    const emailsResponse = await fetch("https://api.github.com/user/emails", {
      headers: githubHeaders(tokens.access_token),
    });
    if (emailsResponse.ok) {
      const emails = (await emailsResponse.json()) as Array<{
        email: string;
        primary: boolean;
        verified: boolean;
      }>;
      email = emails.find((entry) => entry.primary && entry.verified)?.email ?? email;
    }

    const name = user.name?.trim() || user.login;
    const sub = `github:${user.id}`;
    const claims = {
      sub,
      email,
      name,
      image: user.avatar_url ?? "",
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    };

    if (process.env.DATABASE_URL) {
      const [firstName = "", ...rest] = name.split(/\s+/u);
      try {
        await upsertUser({
          clerkId: sub,
          email,
          firstName,
          lastName: rest.join(" "),
          imageUrl: claims.image,
        });
      } catch (error) {
        // Signing in must not depend on the database being reachable.
        console.error("Failed to sync user to database", error);
      }
    }

    // A desktop/web client that started this flow gets a one-time exchange
    // code at its allowlisted return URL instead of an in-site page; the
    // browser session cookie below still signs this browser in too.
    const clientReturn = pending.desktop ? desktopReturnUrl(pending.desktop.returnUrl) : null;
    const toClient =
      clientReturn !== null &&
      typeof pending.desktop?.challenge === "string" &&
      isPkceChallenge(pending.desktop.challenge) &&
      typeof pending.desktop?.state === "string" &&
      pending.desktop.state.length > 0 &&
      pending.desktop.state.length <= 128;
    let location = safeRedirectPath(pending.redirect);
    if (toClient) {
      const code = signDesktopExchange(
        {
          ...claims,
          ch: pending.desktop?.challenge ?? "",
          exp: Math.floor(Date.now() / 1000) + DESKTOP_EXCHANGE_TTL_SECONDS,
        },
        key,
      );
      const target = new URL(clientReturn);
      target.searchParams.set("code", code);
      target.searchParams.set("state", pending.desktop?.state ?? "");
      location = target.toString();
    }

    const response = new Response(null, {
      status: 302,
      headers: {
        Location: location,
        "Cache-Control": "no-store",
      },
    });
    response.headers.append(
      "Set-Cookie",
      cookieHeader(SESSION_COOKIE, signSession(claims, key), {
        maxAge: SESSION_TTL_SECONDS,
        secure,
      }),
    );
    return respond(response);
  } catch (error) {
    console.error("GitHub sign-in failed", error);
    return respond(fail("Something went wrong talking to GitHub. Try again.", 502));
  }
}

// Vercel's Node runtime dispatches /api files by named method exports.
export const GET = handler;
