import type { Clerk } from "@clerk/clerk-js";

type ClerkInstance = InstanceType<typeof Clerk>;
type ClerkUser = NonNullable<Parameters<Parameters<ClerkInstance["addListener"]>[0]>[0]["user"]>;
type LoadOptions = Parameters<ClerkInstance["load"]>[0];

export interface AuthUserSnapshot {
  id: string;
  email: string;
  fullName: string;
  firstName: string;
  imageUrl: string;
}

/** Only same-origin paths may be post-auth destinations. Anything else falls back. */
export function safeRedirectPath(
  value: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!value) return fallback;
  try {
    const url = new URL(value, "https://dak.local");
    if (url.origin !== "https://dak.local") return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/** Frontend API domain encoded in a publishable key like `pk_live_<base64>$`. */
export function clerkFrontendDomain(publishableKey: string): string {
  const encoded = publishableKey.split("_")[2];
  if (!encoded) throw new Error("Malformed Clerk publishable key");
  const domain = atob(encoded).replace(/\$$/, "");
  if (!domain) throw new Error("Malformed Clerk publishable key");
  return domain;
}

export function displayNameFor(
  snapshot: Pick<AuthUserSnapshot, "fullName" | "firstName" | "email">,
): string {
  if (snapshot.fullName.trim()) return snapshot.fullName.trim();
  if (snapshot.firstName.trim()) return snapshot.firstName.trim();
  const localPart = snapshot.email.split("@")[0] ?? "";
  return localPart || "Account";
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "");
  return (initials || "DA").toUpperCase();
}

function snapshotUser(user: ClerkUser): AuthUserSnapshot {
  const email =
    user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? "";
  const snapshot: AuthUserSnapshot = {
    id: user.id,
    email,
    fullName: user.fullName ?? "",
    firstName: user.firstName ?? "",
    imageUrl: user.imageUrl ?? "",
  };
  return { ...snapshot, fullName: snapshot.fullName || displayNameFor(snapshot) };
}

const APPEARANCE = {
  variables: {
    colorPrimary: "#ffffff",
    colorBackground: "#0b0b0b",
    colorText: "#f5f5f5",
    colorTextSecondary: "#a3a3a3",
    colorInputBackground: "#141414",
    colorInputText: "#f5f5f5",
    colorNeutral: "#ffffff",
    borderRadius: "8px",
    fontFamily: '"Bricolage Grotesque", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
};

let clerkPromise: Promise<ClerkInstance> | null = null;
let lastSyncedUserId: string | null = null;

// Remembers "this browser has signed in before" so the Clerk bundle only
// auto-loads on idle for returning users. Anonymous readers who never touch
// an auth control never download it.
const AUTH_HINT_KEY = "dak-signed-in";

function hasAuthHint(): boolean {
  try {
    return window.localStorage.getItem(AUTH_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function setAuthHint(signedIn: boolean): void {
  try {
    if (signedIn) window.localStorage.setItem(AUTH_HINT_KEY, "1");
    else window.localStorage.removeItem(AUTH_HINT_KEY);
  } catch {
    // Storage can be unavailable (private mode, blocked cookies). The
    // session still works; we just lose the idle-load shortcut.
  }
}

const CLERK_LOAD_TIMEOUT_MS = 15_000;

function loadClerkUiBundle(domain: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (complete: () => void): void => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      complete();
    };
    const timer = globalThis.setTimeout(
      () => finish(() => reject(new Error("Timed out loading the Clerk UI bundle"))),
      CLERK_LOAD_TIMEOUT_MS,
    );
    const script = document.createElement("script");
    script.src = `https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.addEventListener("load", () => finish(resolve), { once: true });
    script.addEventListener(
      "error",
      () => finish(() => reject(new Error("Failed to load the Clerk UI bundle"))),
      {
        once: true,
      },
    );
    document.head.appendChild(script);
  });
}

export async function withClerkLoadTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = globalThis.setTimeout(
      () => reject(new Error("Timed out loading Clerk")),
      CLERK_LOAD_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) globalThis.clearTimeout(timer);
  }
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function initialRedirectTarget(): string {
  const modeRoot = document.querySelector<HTMLElement>("[data-auth-mode]");
  const onGuardPage = document.querySelector<HTMLElement>("[data-auth-guard]") !== null;
  if (modeRoot || onGuardPage) {
    const requested = new URLSearchParams(window.location.search).get("redirect_url");
    return safeRedirectPath(requested, "/dashboard");
  }
  return currentPath();
}

async function loadClerk(publishableKey: string): Promise<ClerkInstance> {
  const domain = clerkFrontendDomain(publishableKey);
  await loadClerkUiBundle(domain);
  const { Clerk: ClerkCtor } = await import("@clerk/clerk-js");
  const clerk = new ClerkCtor(publishableKey);
  const target = initialRedirectTarget();
  const uiCtor = (window as { __internal_ClerkUICtor?: unknown }).__internal_ClerkUICtor;
  const ui = uiCtor ? ({ ClerkUI: uiCtor } as NonNullable<LoadOptions>["ui"]) : undefined;
  await withClerkLoadTimeout(
    clerk.load({
      ui,
      appearance: APPEARANCE,
      signInUrl: "/sign-in",
      signUpUrl: "/sign-up",
      signInFallbackRedirectUrl: target,
      signUpFallbackRedirectUrl: target,
      afterSignOutUrl: "/",
    }),
  );
  return clerk;
}

function ensureClerk(publishableKey: string): Promise<ClerkInstance> {
  clerkPromise ??= loadClerk(publishableKey).catch((error: unknown) => {
    clerkPromise = null;
    throw error;
  });
  return clerkPromise;
}

function setText(selector: string, value: string): void {
  document.querySelectorAll(selector).forEach((el) => {
    el.textContent = value;
  });
}

async function syncAccountToBackend(clerk: ClerkInstance): Promise<void> {
  setText("[data-auth-sync-status]", "Saving your account...");
  try {
    const token = await clerk.session?.getToken();
    if (!token) throw new Error("No session token");
    const response = await fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`Account sync failed (${response.status})`);
  } catch {
    // The webhook is the durable sync path. This best-effort call only
    // surfaces a status line, so a failure must never block the page.
    setText("[data-auth-sync-status]", "");
    return;
  }
  setText("[data-auth-sync-status]", "Account saved.");
}

function renderAuthState(user: AuthUserSnapshot | null): void {
  document.querySelectorAll<HTMLElement>("[data-auth-loading]").forEach((el) => {
    el.hidden = true;
  });
  document.querySelectorAll<HTMLElement>("[data-auth-signed-out]").forEach((el) => {
    el.hidden = user !== null;
  });
  document.querySelectorAll<HTMLElement>("[data-auth-signed-in]").forEach((el) => {
    el.hidden = user === null;
  });
  document.querySelectorAll<HTMLElement>("[data-auth-controls]").forEach((el) => {
    el.setAttribute("aria-busy", "false");
  });
  if (!user) return;

  const name = displayNameFor(user);
  setText("[data-auth-user-name]", name);
  setText("[data-auth-user-email]", user.email);
  setText("[data-auth-user-greeting]", `Welcome back, ${name.split(" ")[0] ?? name}`);
  setText("[data-auth-user-initials]", initialsFor(name));
  document.querySelectorAll<HTMLImageElement>("[data-auth-user-avatar-img]").forEach((img) => {
    if (user.imageUrl) {
      img.src = user.imageUrl;
      img.hidden = false;
    } else {
      img.hidden = true;
      img.removeAttribute("src");
    }
  });
  document.querySelectorAll<HTMLElement>("[data-auth-user-initials]").forEach((el) => {
    const sibling = el.parentElement?.querySelector<HTMLImageElement>(
      "[data-auth-user-avatar-img]",
    );
    el.hidden = sibling !== null && sibling !== undefined && !sibling.hidden;
  });
}

function renderUnavailable(): void {
  // No publishable key (or Clerk failed to load): sign-in links keep their
  // plain /sign-in hrefs and guarded pages show their signed-out panels.
  document.querySelectorAll<HTMLElement>("[data-auth-unavailable]").forEach((el) => {
    el.hidden = false;
  });
  renderAuthState(null);
}

const GITHUB_SIGN_IN_PATH = "/api/auth/github/start";

/**
 * Sign-in without an auth vendor: the site sends visitors to GitHub (see
 * AUTH.md) and the server keeps a signed HttpOnly session cookie. Drives the
 * same data attributes as the Clerk path, so pages need no changes.
 */
export function initGithubAuth(): void {
  const modeRoot = document.querySelector<HTMLElement>("[data-auth-mode]");
  const guardRoot = document.querySelector<HTMLElement>("[data-auth-guard]");

  const targetFor = (trigger: HTMLElement): string => {
    if (trigger.dataset.redirectUrl) {
      return safeRedirectPath(trigger.dataset.redirectUrl, currentPath());
    }
    return modeRoot || guardRoot ? initialRedirectTarget() : currentPath();
  };
  const goToGithub = (trigger: HTMLElement): void => {
    window.location.assign(
      `${GITHUB_SIGN_IN_PATH}?redirect_url=${encodeURIComponent(targetFor(trigger))}`,
    );
  };
  const signOut = async (): Promise<void> => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch (error) {
      console.error("Failed to sign out", error);
    }
    setAuthHint(false);
    renderAuthState(null);
    window.location.assign(guardRoot ? "/" : currentPath());
  };

  const bind = (selector: string, handler: (trigger: HTMLElement) => void): void => {
    document.querySelectorAll<HTMLElement>(selector).forEach((trigger) => {
      trigger.addEventListener("click", (event) => {
        event.preventDefault();
        handler(trigger);
      });
    });
  };
  bind("[data-clerk-sign-in]", goToGithub);
  bind("[data-clerk-sign-up]", goToGithub);
  bind("[data-clerk-profile]", () => window.location.assign("/dashboard"));
  bind("[data-clerk-sign-out]", () => void signOut());

  // Anonymous readers never call the API; returning visitors and auth pages do.
  if (!modeRoot && !guardRoot && !hasAuthHint()) {
    renderAuthState(null);
    return;
  }
  void (async () => {
    try {
      const response = await fetch("/api/me", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error(`Not signed in (${response.status})`);
      const body = (await response.json()) as {
        user: { id: string; email: string; firstName: string; lastName: string; imageUrl: string };
        synced?: boolean;
      };
      const snapshot: AuthUserSnapshot = {
        id: body.user.id,
        email: body.user.email,
        firstName: body.user.firstName,
        fullName: `${body.user.firstName} ${body.user.lastName}`.trim(),
        imageUrl: body.user.imageUrl,
      };
      setAuthHint(true);
      renderAuthState(snapshot);
      if (modeRoot) {
        window.location.replace(initialRedirectTarget());
        return;
      }
      setText("[data-auth-sync-status]", body.synced ? "Account saved." : "");
    } catch {
      setAuthHint(false);
      renderAuthState(null);
    }
  })();
}

export function initAuth(): void {
  if (document.documentElement.dataset.githubAuth === "1") {
    initGithubAuth();
    return;
  }
  const publishableKey = document.documentElement.dataset.clerkPublishableKey ?? "";
  const hasAuthTriggers =
    document.querySelector(
      "[data-auth-controls], [data-clerk-sign-in], [data-clerk-sign-up], [data-clerk-profile], [data-auth-mode], [data-auth-guard]",
    ) !== null;

  const resolveTarget = (trigger: HTMLElement): string => {
    if (trigger.dataset.redirectUrl)
      return safeRedirectPath(trigger.dataset.redirectUrl, currentPath());
    const onAuthPage =
      trigger.hasAttribute("data-auth-mode") ||
      trigger.hasAttribute("data-auth-guard") ||
      document.querySelector("[data-auth-mode], [data-auth-guard]") !== null;
    if (onAuthPage) return initialRedirectTarget();
    return currentPath();
  };

  const modeRoot = document.querySelector<HTMLElement>("[data-auth-mode]");
  const guardRoot = document.querySelector<HTMLElement>("[data-auth-guard]");
  let listenerAttached = false;
  let autoOpened = false;

  const attachListener = (clerk: ClerkInstance): void => {
    if (listenerAttached) return;
    listenerAttached = true;
    clerk.addListener(({ user }) => {
      if (user === undefined) return;
      const snapshot = user ? snapshotUser(user) : null;
      setAuthHint(snapshot !== null);
      renderAuthState(snapshot);
      if (snapshot) {
        if (modeRoot) {
          window.location.replace(initialRedirectTarget());
          return;
        }
        if (lastSyncedUserId !== snapshot.id) {
          lastSyncedUserId = snapshot.id;
          void syncAccountToBackend(clerk);
        }
      } else if ((modeRoot || guardRoot) && !autoOpened) {
        // Open once. If the visitor dismisses the modal, the page's own
        // signed-out panel stays as the way back in.
        autoOpened = true;
        void openSignIn(modeRoot ?? guardRoot ?? document.body);
      }
    });
  };

  const loadClerkOnce = async (): Promise<ClerkInstance> => {
    const clerk = await ensureClerk(publishableKey);
    attachListener(clerk);
    return clerk;
  };

  const openSignIn = async (trigger: HTMLElement): Promise<void> => {
    if (!publishableKey) return;
    try {
      const clerk = await loadClerkOnce();
      const target = resolveTarget(trigger);
      clerk.openSignIn({
        appearance: APPEARANCE,
        forceRedirectUrl: target,
        signInUrl: "/sign-in",
        signUpUrl: "/sign-up",
      });
    } catch (error) {
      // A sign-in control must never look dead: fall back to the dedicated
      // page, which reports the failure instead of doing nothing.
      console.error("Failed to open sign-in", error);
      if (window.location.pathname !== "/sign-in") {
        const redirect = trigger.dataset.redirectUrl
          ? `?redirect_url=${encodeURIComponent(safeRedirectPath(trigger.dataset.redirectUrl, "/dashboard"))}`
          : "";
        window.location.assign(`/sign-in${redirect}`);
      }
    }
  };

  const openSignUp = async (trigger: HTMLElement): Promise<void> => {
    if (!publishableKey) return;
    try {
      const clerk = await loadClerkOnce();
      const target = resolveTarget(trigger);
      clerk.openSignUp({
        appearance: APPEARANCE,
        forceRedirectUrl: target,
        signInUrl: "/sign-in",
      });
    } catch (error) {
      console.error("Failed to open sign-up", error);
      if (window.location.pathname !== "/sign-up") {
        const redirect = trigger.dataset.redirectUrl
          ? `?redirect_url=${encodeURIComponent(safeRedirectPath(trigger.dataset.redirectUrl, "/dashboard"))}`
          : "";
        window.location.assign(`/sign-up${redirect}`);
      }
    }
  };

  const openProfile = async (): Promise<void> => {
    if (!publishableKey) return;
    try {
      const clerk = await loadClerkOnce();
      clerk.openUserProfile({ appearance: APPEARANCE });
    } catch (error) {
      console.error("Failed to open account profile", error);
      if (window.location.pathname !== "/dashboard") {
        window.location.assign("/dashboard");
      }
    }
  };

  const signOut = async (): Promise<void> => {
    if (!publishableKey) return;
    try {
      const clerk = await loadClerkOnce();
      lastSyncedUserId = null;
      await clerk.signOut();
    } catch (error) {
      console.error("Failed to sign out", error);
    } finally {
      renderAuthState(null);
      if (document.querySelector("[data-auth-guard]")) {
        window.location.assign("/");
      }
    }
  };

  const bind = (selector: string, handler: (trigger: HTMLElement) => void): void => {
    document.querySelectorAll<HTMLElement>(selector).forEach((trigger) => {
      trigger.addEventListener("click", (event) => {
        // Anchors keep working as plain links when Clerk is unavailable or
        // still loading; only enhance once we know the key is configured.
        if (!publishableKey) return;
        event.preventDefault();
        handler(trigger);
      });
    });
  };
  bind("[data-clerk-sign-in]", (trigger) => void openSignIn(trigger));
  bind("[data-clerk-sign-up]", (trigger) => void openSignUp(trigger));
  bind("[data-clerk-profile]", () => void openProfile());
  bind("[data-clerk-sign-out]", () => void signOut());

  if (!publishableKey) {
    renderUnavailable();
    return;
  }
  if (!hasAuthTriggers) return;

  // Warm the Clerk bundle on intent so the modal opens without a hitch.
  const warm = (): void => {
    void loadClerkOnce().catch(() => undefined);
  };
  document
    .querySelectorAll("[data-clerk-sign-in], [data-clerk-sign-up], [data-clerk-profile]")
    .forEach((trigger) => {
      trigger.addEventListener("pointerenter", warm, { once: true });
      trigger.addEventListener("focus", warm, { once: true });
    });

  const start = async (): Promise<void> => {
    try {
      await loadClerkOnce();
    } catch (error) {
      console.error("Failed to load Clerk", error);
      renderUnavailable();
    }
  };

  // Auth pages load Clerk right away. Everywhere else, only returning
  // signed-in browsers (see AUTH_HINT_KEY) load it on idle so the nav can
  // reflect their session; everyone else loads it on first auth intent.
  if (modeRoot !== null || guardRoot !== null) {
    void start();
  } else if (hasAuthHint()) {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => void start(), { timeout: 2500 });
    } else {
      window.setTimeout(() => void start(), 1500);
    }
  } else {
    // No hint of a previous sign-in in this browser: show the signed-out
    // controls right away and load Clerk only on first auth intent. (If a
    // session cookie survived a storage clear, the first click loads Clerk
    // and the listener corrects the nav.)
    renderAuthState(null);
  }
}
