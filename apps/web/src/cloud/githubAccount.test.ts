// @vitest-environment jsdom
import { sha256 } from "@noble/hashes/sha2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  clearGithubAccount,
  completeGithubSignIn,
  readStoredGithubAccount,
  refreshGithubAccount,
  startGithubSignIn,
} from "./githubAccount";

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

const ACCOUNT_API = "https://dak-code.vercel.app";

beforeEach(() => {
  vi.stubEnv("VITE_DAK_ACCOUNT_API_URL", ACCOUNT_API);
  window.localStorage.clear();
  clearGithubAccount();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("githubAccount", () => {
  it("stages a PKCE sign-in against the account API and opens the website", async () => {
    const opened: Array<string> = [];
    vi.stubGlobal(
      "open",
      vi.fn((url: string) => {
        opened.push(url);
        return {};
      }),
    );

    await startGithubSignIn({ next: "/welcome" });

    expect(opened).toHaveLength(1);
    const startUrl = new URL(opened[0] ?? "");
    expect(startUrl.origin + startUrl.pathname).toBe(`${ACCOUNT_API}/api/auth/github/start`);
    expect(startUrl.searchParams.get("return_url")).toBe(
      `${window.location.origin}/auth/github-return`,
    );
    const challenge = startUrl.searchParams.get("code_challenge") ?? "";
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/u);

    const pending = JSON.parse(
      window.localStorage.getItem("dak.githubAccount.pending") ?? "{}",
    ) as { verifier: string; state: string; next: string };
    expect(pending.next).toBe("/welcome");
    expect(base64Url(sha256(new TextEncoder().encode(pending.verifier)))).toBe(challenge);
    expect(startUrl.searchParams.get("desktop_state")).toBe(pending.state);
  });

  it("trades the exchange code for a stored session and returns the next path", async () => {
    vi.stubGlobal(
      "open",
      vi.fn(() => ({})),
    );
    await startGithubSignIn({ next: "/settings/integrations" });
    const pending = JSON.parse(
      window.localStorage.getItem("dak.githubAccount.pending") ?? "{}",
    ) as { verifier: string; state: string };

    const exchangeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`${ACCOUNT_API}/api/auth/desktop/exchange`);
      expect(JSON.parse(String(init?.body))).toEqual({
        code: "dakx1.code",
        verifier: pending.verifier,
      });
      return Response.json({
        token: "dak1.session",
        user: {
          id: "github:42",
          email: "ada@example.com",
          name: "Ada Lovelace",
          image: "https://avatars.example/ada.png",
        },
      });
    });
    vi.stubGlobal("fetch", exchangeFetch);

    const result = await completeGithubSignIn("dakx1.code", pending.state);
    expect(result.next).toBe("/settings/integrations");
    expect(result.user.id).toBe("github:42");
    expect(readStoredGithubAccount()?.token).toBe("dak1.session");
    expect(window.localStorage.getItem("dak.githubAccount.pending")).toBeNull();
  });

  it("refuses a mismatched state without calling the exchange endpoint", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(completeGithubSignIn("dakx1.code", "wrong-state")).rejects.toThrowError("expired");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears the stored session when the account API says it expired", async () => {
    window.localStorage.setItem("dak.githubAccount.token", "dak1.session");
    window.localStorage.setItem(
      "dak.githubAccount.user",
      JSON.stringify({ id: "github:42", email: "ada@example.com", name: "Ada", image: "" }),
    );
    clearGithubAccount();
    window.localStorage.setItem("dak.githubAccount.token", "dak1.session");
    window.localStorage.setItem(
      "dak.githubAccount.user",
      JSON.stringify({ id: "github:42", email: "ada@example.com", name: "Ada", image: "" }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
    );

    // Re-prime the module cache from storage, then refresh.
    window.localStorage.setItem("dak.githubAccount.token", "dak1.session");
    const { storeGithubAccount } = await import("./githubAccount");
    storeGithubAccount({
      token: "dak1.session",
      user: { id: "github:42", email: "ada@example.com", name: "Ada", image: "" },
    });
    await expect(refreshGithubAccount()).resolves.toBeNull();
    expect(readStoredGithubAccount()).toBeNull();
  });
});
