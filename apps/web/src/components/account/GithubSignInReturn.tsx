import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { completeGithubSignIn } from "../../cloud/githubAccount";
import { Button } from "../ui/button";

interface SignInResult {
  readonly code: string;
  readonly state: string;
}

function readSignInResult(): SignInResult {
  // Browser builds carry ?code&state in the address bar; the desktop carries
  // them inside the hash route the deep link was converted to.
  const routed = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : `${window.location.pathname}${window.location.search}`;
  const params = new URL(routed, "https://dak.local").searchParams;
  return { code: params.get("code") ?? "", state: params.get("state") ?? "" };
}

/**
 * Landing page for the GitHub website handoff, in both shapes: the browser
 * return page (/auth/github-return) and the desktop deep link converted to
 * #/auth/github-return. Trades the exchange code for this device's session,
 * then continues to wherever sign-in was started.
 */
export function GithubSignInReturn() {
  const navigate = useNavigate();
  const startedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const { code, state } = readSignInResult();
    void completeGithubSignIn(code, state)
      .then(({ next }) => {
        const target = next.startsWith("/") && !next.startsWith("//") ? next : "/";
        return navigate({ href: target, replace: true });
      })
      .catch((caught: unknown) => {
        setError(
          caught instanceof Error
            ? caught.message
            : "GitHub sign-in could not be finished. Start again from the app.",
        );
      });
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm text-center">
        {error !== null ? (
          <>
            <h1 className="text-xl font-semibold tracking-tight">Sign-in could not finish</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{error}</p>
            <Button className="mt-5" onClick={() => void navigate({ href: "/" })}>
              Back to DAK
            </Button>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold tracking-tight">Signing you in with GitHub</h1>
            <p className="mt-2 text-sm text-muted-foreground">One moment…</p>
          </>
        )}
      </div>
    </div>
  );
}
