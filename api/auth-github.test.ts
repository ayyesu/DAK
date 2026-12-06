import * as NodeCrypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { GET as accountMcpHandler } from "./account-mcp.js";
import { authenticate } from "./_lib/authenticate.js";
import {
  desktopReturnUrl,
  safeRedirectPath,
  SESSION_COOKIE,
  sessionSigningKey,
  signDesktopExchange,
  signSession,
  verifyDesktopExchange,
  verifySession,
} from "./_lib/session.js";
import { POST as exchangeHandler } from "./auth/desktop/exchange.js";
import { GET as callbackHandler } from "./auth/github/callback.js";
import { GET as startHandler } from "./auth/github/start.js";
import { POST as logoutHandler } from "./auth/logout.js";
import { GET as meHandler } from "./me.js";

const ENV_KEYS = [
  "CLERK_SECRET_KEY",
  "DATABASE_URL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "DAK_SESSION_SECRET",
] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GITHUB_CLIENT_ID = "Iv1.test";
  process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const key = () => sessionSigningKey() as Buffer;
const claims = (overrides: Partial<Parameters<typeof signSession>[0]> = {}) => ({
  sub: "github:42",
  email: "ada@example.com",
  name: "Ada Lovelace",
  image: "https://avatars.example/ada.png",
  exp: Math.floor(Date.now() / 1000) + 600,
  ...overrides,
});
const cookieValue = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .find((entry) => entry.startsWith(`${name}=`))
    ?.split(";")[0]
    ?.slice(name.length + 1);

describe("vercel handler signature", () => {
  // Vercel's Node runtime dispatches /api files by named method exports, not
  // the legacy default-export function. Without these the deployed function
  // throws before the handler body ever runs (500 FUNCTION_INVOCATION_FAILED).
  // These tests import through the named exports themselves.
  it("handles requests through the named GET export", async () => {
    delete process.env.GITHUB_CLIENT_ID;
    const response = await startHandler(new Request("https://dak.example/api/auth/github/start"));
    expect(response.status).toBe(503);
  });
});

describe("session tokens", () => {
  it("round-trips and rejects tampering, expiry and the wrong key", () => {
    const token = signSession(claims(), key());
    expect(verifySession(token, key())?.sub).toBe("github:42");
    const [prefix, payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify(claims({ sub: "github:1" }))).toString("base64url");
    expect(verifySession(`${prefix}.${forged}.${sig}`, key())).toBeNull();
    expect(verifySession(`${prefix}.${payload}.x${sig}`, key())).toBeNull();
    expect(verifySession(signSession(claims({ exp: 5 }), key()), key())).toBeNull();
    process.env.GITHUB_CLIENT_SECRET = "a-different-secret";
    expect(verifySession(token, key())).toBeNull();
  });

  it("only allows same-origin redirect paths", () => {
    expect(safeRedirectPath("/dashboard?tab=1")).toBe("/dashboard?tab=1");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:1",
      "",
    ]) {
      expect(safeRedirectPath(bad)).toBe("/dashboard");
    }
  });
});

describe("GET /api/auth/github/start", () => {
  it("is unavailable until GitHub is configured", async () => {
    delete process.env.GITHUB_CLIENT_ID;
    const response = await startHandler(new Request("https://dak.example/api/auth/github/start"));
    expect(response.status).toBe(503);
  });

  it("redirects to GitHub with state, PKCE and a callback on this site", async () => {
    const response = await startHandler(
      new Request("https://dak.example/api/auth/github/start?redirect_url=/dashboard"),
    );
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get("location") ?? "");
    expect(target.origin + target.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://dak.example/api/auth/github/callback",
    );
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("scope")).toBe("read:user user:email");
    const cookie = response.headers.getSetCookie()[0] ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
  });
});

describe("GET /api/auth/github/callback", () => {
  const begin = async (redirect = "/dashboard") => {
    const start = await startHandler(
      new Request(`https://dak.example/api/auth/github/start?redirect_url=${redirect}`),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    return { state, cookie: `dak_oauth=${cookieValue(start, "dak_oauth")}` };
  };
  const stubGithub = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/login/oauth/access_token"))
          return Response.json({ access_token: "gho_x" });
        if (url.endsWith("/user")) {
          return Response.json({
            id: 42,
            login: "ada",
            name: "Ada Lovelace",
            email: null,
            avatar_url: "https://avatars.example/ada.png",
          });
        }
        if (url.endsWith("/user/emails")) {
          return Response.json([
            { email: "old@example.com", primary: false, verified: true },
            { email: "ada@example.com", primary: true, verified: true },
          ]);
        }
        return new Response("", { status: 404 });
      }),
    );

  it("signs the user in and /api/me then knows who they are", async () => {
    stubGithub();
    const { state, cookie } = await begin();
    const response = await callbackHandler(
      new Request(`https://dak.example/api/auth/github/callback?code=abc&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/dashboard");
    const session = cookieValue(response, SESSION_COOKIE);
    expect(session).toBeTruthy();
    const setCookies = response.headers.getSetCookie().join("\n");
    expect(setCookies).toMatch(
      new RegExp(`${SESSION_COOKIE}=[^;]+; Path=/; Max-Age=\\d+; HttpOnly; SameSite=Lax; Secure`),
    );
    expect(setCookies).toContain("dak_oauth=; Path=/api/auth/github; Max-Age=0");

    const me = await meHandler(
      new Request("https://dak.example/api/me", {
        headers: { cookie: `${SESSION_COOKIE}=${session}` },
      }),
    );
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({
      user: { id: "github:42", email: "ada@example.com", firstName: "Ada", lastName: "Lovelace" },
    });
  });

  it("rejects a wrong state, a missing cookie and a provider error", async () => {
    stubGithub();
    const { cookie } = await begin();
    const wrongState = await callbackHandler(
      new Request("https://dak.example/api/auth/github/callback?code=abc&state=nope", {
        headers: { cookie },
      }),
    );
    expect(wrongState.status).toBe(400);
    expect(cookieValue(wrongState, SESSION_COOKIE)).toBeUndefined();
    const noCookie = await callbackHandler(
      new Request("https://dak.example/api/auth/github/callback?code=abc&state=nope"),
    );
    expect(noCookie.status).toBe(400);
    const denied = await callbackHandler(
      new Request("https://dak.example/api/auth/github/callback?error=access_denied", {
        headers: { cookie },
      }),
    );
    expect(denied.status).toBe(400);
  });

  it("never redirects off-site after sign-in", async () => {
    stubGithub();
    const { state, cookie } = await begin("https://evil.example");
    const response = await callbackHandler(
      new Request(`https://dak.example/api/auth/github/callback?code=abc&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(response.headers.get("location")).toBe("/dashboard");
  });
});

describe("desktop exchange handoff", () => {
  const verifier = "v".repeat(64);
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  const desktopStartUrl = (returnUrl: string) =>
    `https://dak.example/api/auth/github/start?return_url=${encodeURIComponent(returnUrl)}&code_challenge=${challenge}&desktop_state=client-state`;

  const exchange = (code: string, attemptVerifier = verifier) =>
    exchangeHandler(
      new Request("https://dak.example/api/auth/desktop/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "dak://app" },
        body: JSON.stringify({ code, verifier: attemptVerifier }),
      }),
    );

  it("only accepts allowlisted client return URLs", () => {
    expect(desktopReturnUrl("dak://app/auth/callback?code=x")).toBe("dak://app/auth/callback");
    expect(desktopReturnUrl("dak-dev://app/auth/callback")).toBe("dak-dev://app/auth/callback");
    expect(desktopReturnUrl("https://app.dak.codes/auth/github-return")).toBe(
      "https://app.dak.codes/auth/github-return",
    );
    expect(desktopReturnUrl("http://localhost:5173/auth/github-return")).toBe(
      "http://localhost:5173/auth/github-return",
    );
    for (const bad of [
      "https://evil.example/auth/callback",
      "dak://app/evil",
      "https://app.dak.codes.evil.example/auth/github-return",
      "dak://app/auth/callback@evil.example",
      "",
      null,
    ]) {
      expect(desktopReturnUrl(bad)).toBeNull();
    }
  });

  it("signs exchange tokens that only the verifier holder can redeem", async () => {
    const code = signDesktopExchange({ ...claims(), ch: challenge }, key());
    expect(verifyDesktopExchange(code, key())?.sub).toBe("github:42");
    expect(verifyDesktopExchange(`${code}x`, key())).toBeNull();
    expect(
      verifyDesktopExchange(
        signDesktopExchange({ ...claims({ exp: 5 }), ch: challenge }, key()),
        key(),
      ),
    ).toBeNull();

    const ok = await exchange(code);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe("dak://app");
    const body = (await ok.json()) as { token: string; user: { id: string; name: string } };
    expect(body.user).toMatchObject({ id: "github:42", name: "Ada Lovelace" });
    expect(verifySession(body.token, key())?.sub).toBe("github:42");

    expect((await exchange(code, "w".repeat(64))).status).toBe(401);
    expect((await exchange("dakx1.nope.nope")).status).toBe(401);
  });

  it("skips GitHub when the browser already holds a website session", async () => {
    const sessionCookie = `${SESSION_COOKIE}=${signSession(claims(), key())}`;
    const response = await startHandler(
      new Request(desktopStartUrl("dak://app/auth/callback"), {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get("location") ?? "");
    expect(`${target.protocol}//${target.host}${target.pathname}`).toBe("dak://app/auth/callback");
    expect(target.searchParams.get("state")).toBe("client-state");
    const code = target.searchParams.get("code") ?? "";
    expect(code.startsWith("dakx1.")).toBe(true);
    expect(verifyDesktopExchange(code, key())?.ch).toBe(challenge);
  });

  it("returns to the desktop instead of an in-site page after GitHub sign-in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/login/oauth/access_token"))
          return Response.json({ access_token: "gho_x" });
        if (url.endsWith("/user"))
          return Response.json({
            id: 42,
            login: "ada",
            name: "Ada Lovelace",
            email: "ada@example.com",
            avatar_url: "https://avatars.example/ada.png",
          });
        if (url.endsWith("/user/emails")) return Response.json([]);
        return new Response("", { status: 404 });
      }),
    );

    const start = await startHandler(new Request(desktopStartUrl("dak://app/auth/callback")));
    expect(new URL(start.headers.get("location") ?? "").origin).toBe("https://github.com");
    const pending = JSON.parse(
      Buffer.from(cookieValue(start, "dak_oauth") ?? "", "base64url").toString("utf8"),
    ) as { desktop?: { challenge: string } };
    expect(pending.desktop?.challenge).toBe(challenge);
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await callbackHandler(
      new Request(`https://dak.example/api/auth/github/callback?code=abc&state=${state}`, {
        headers: { cookie: `dak_oauth=${cookieValue(start, "dak_oauth")}` },
      }),
    );
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get("location") ?? "");
    expect(`${target.protocol}//${target.host}${target.pathname}`).toBe("dak://app/auth/callback");
    expect(target.searchParams.get("state")).toBe("client-state");
    const code = target.searchParams.get("code") ?? "";

    const exchanged = await exchange(code);
    expect(exchanged.status).toBe(200);
    const body = (await exchanged.json()) as { user: { email: string } };
    expect(body.user.email).toBe("ada@example.com");
  });

  it("ignores a client return URL that is not allowlisted", async () => {
    const response = await startHandler(
      new Request(desktopStartUrl("https://evil.example/auth/callback")),
    );
    expect(new URL(response.headers.get("location") ?? "").origin).toBe("https://github.com");
  });
});

describe("authenticate", () => {
  it("accepts a session as a cookie or a bearer token, and refuses a bad one", async () => {
    const token = signSession(claims(), key());
    const viaCookie = await authenticate(
      new Request("https://dak.example/api/me", {
        headers: { cookie: `${SESSION_COOKIE}=${token}` },
      }),
    );
    const viaBearer = await authenticate(
      new Request("https://dak.example/api/me", { headers: { authorization: `Bearer ${token}` } }),
    );
    expect(viaCookie?.id).toBe("github:42");
    expect(viaBearer?.id).toBe("github:42");
    expect(
      await authenticate(
        new Request("https://dak.example/api/me", {
          headers: { authorization: `Bearer ${token}x` },
        }),
      ),
    ).toBeNull();
  });

  it("does not let another site use the cookie for a state-changing request", async () => {
    const cookie = `${SESSION_COOKIE}=${signSession(claims(), key())}`;
    const put = (origin?: string) =>
      authenticate(
        new Request("https://dak.example/api/account-mcp", {
          method: "PUT",
          headers: { cookie, ...(origin ? { origin } : {}) },
        }),
      );
    expect(await put("https://evil.example")).toBeNull();
    expect(await put()).toBeNull();
    expect((await put("https://dak.example"))?.id).toBe("github:42");
  });
});

describe("account presets and logout", () => {
  it("requires a signed-in user and works once configured for GitHub only", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@host.invalid/db";
    const response = await accountMcpHandler(new Request("https://dak.example/api/account-mcp"));
    expect(response.status).toBe(401);
  });

  it("clears the session cookie, same-origin only", async () => {
    const ok = await logoutHandler(
      new Request("https://dak.example/api/auth/logout", {
        method: "POST",
        headers: { origin: "https://dak.example" },
      }),
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get("set-cookie")).toContain("Max-Age=0");
    const cross = await logoutHandler(
      new Request("https://dak.example/api/auth/logout", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(cross.status).toBe(403);
  });
});
