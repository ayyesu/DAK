import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";

import { codexAuthDeliveryUrl, readCodexAuthHandoff } from "@dak/shared/codexAuthHandoff";
import { receiveCodexAuthCallback, CodexAuthCallbackError } from "./CodexAuthCallback.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import { providerAuthReturnUrl } from "@dak/shared/providerAuthReturnUrl";
import { HostProcessArguments } from "@dak/shared/hostProcess";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopUserData from "./DesktopUserData.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

export class DesktopDeepLinks extends Context.Service<
  DesktopDeepLinks,
  {
    readonly configure: Effect.Effect<
      void,
      never,
      ElectronApp.ElectronApp | ElectronWindow.ElectronWindow | Scope.Scope
    >;
  }
>()("@dak/desktop/app/DesktopDeepLinks") {}

/**
 * The `dak://app/...` deep-link surface: hosted provider sign-in handoffs,
 * returns into provider setup, and the GitHub account sign-in callback.
 * Owning the surface also means owning Electron's single-instance lock, so a
 * deep link always lands in the already-running window.
 */
/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const shell = yield* ElectronShell.ElectronShell;

  // The single-instance lock lives in the userData directory, so the real
  // profile path must be set before claiming it. Must not yield before this
  // point either: Electron can emit ready while bootstrap is suspended.
  const userDataPath = yield* DesktopUserData.resolveUserDataPath(environment);
  yield* electronApp.setPath("userData", userDataPath);
  const isPrimaryInstance = yield* electronApp.requestSingleInstanceLock;

  return DesktopDeepLinks.of({
    configure: Effect.gen(function* () {
      const electronApp = yield* ElectronApp.ElectronApp;
      const electronWindow = yield* ElectronWindow.ElectronWindow;
      const context = yield* Effect.context<ElectronWindow.ElectronWindow>();
      const runPromise = Effect.runPromiseWith(context);

      if (!isPrimaryInstance) {
        yield* electronApp.quit;
        return yield* Effect.interrupt;
      }

      const awaitMainWindow = Effect.gen(function* () {
        const mainWindow = yield* electronWindow.currentMainOrFirst;
        if (Option.isNone(mainWindow)) return yield* Effect.fail("no-main-window" as const);
        return mainWindow.value;
      }).pipe(Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 20 }));

      const revealAt = (destination: string) =>
        Effect.gen(function* () {
          const mainWindow = yield* awaitMainWindow;
          yield* Effect.promise(() => mainWindow.loadURL(destination));
          yield* electronWindow.reveal(mainWindow);
        });

      const startProviderAuthHandoff = (value: string | undefined) => {
        if (!value) return false;
        const request = readCodexAuthHandoff(value, environment.isDevelopment);
        if (!request) return false;
        void runPromise(
          Effect.gen(function* () {
            yield* electronApp.whenReady;
            yield* Effect.tryPromise({
              try: () =>
                receiveCodexAuthCallback(
                  request.authorizationUrl,
                  (url) => runPromise(shell.openExternal(url)),
                  (callbackUrl) => codexAuthDeliveryUrl(request, callbackUrl),
                ),
              catch: () =>
                new CodexAuthCallbackError({
                  detail:
                    "Could not receive hosted web ChatGPT sign-in. Retry or use the redirect URL in the web app.",
                }),
            });
          }).pipe(
            Effect.catch(() => Effect.logWarning("Could not complete ChatGPT desktop handoff.")),
          ),
        );
        return true;
      };

      // The website hands the GitHub exchange code to dak://app/auth/callback;
      // the renderer lives behind hash history, so convert it to the
      // #/auth/github-return route that finishes the trade.
      const resumeGithubSignIn = (value: string | undefined) => {
        if (!value) return false;
        let url: URL;
        try {
          url = new URL(value);
        } catch {
          return false;
        }
        if (
          !["dak:", "dak-dev:"].includes(url.protocol) ||
          url.host !== "app" ||
          url.pathname !== "/auth/callback" ||
          !url.searchParams.get("code") ||
          !url.searchParams.get("state")
        ) {
          return false;
        }
        const params = new URLSearchParams({
          code: url.searchParams.get("code") ?? "",
          state: url.searchParams.get("state") ?? "",
        });
        const destination = `${ElectronProtocol.getDesktopScheme(environment.isDevelopment)}://app/#/auth/github-return?${params.toString()}`;
        void runPromise(
          revealAt(destination).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not return to GitHub sign-in", cause),
            ),
          ),
        );
        return true;
      };

      const resumeProviderAuth = (value: string | undefined) => {
        const destination = providerAuthReturnUrl(value);
        const expectedOrigin = `${ElectronProtocol.getDesktopScheme(environment.isDevelopment)}://app`;
        if (!destination?.startsWith(`${expectedOrigin}/`)) return false;
        void runPromise(
          revealAt(destination).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not return to provider setup", cause),
            ),
          ),
        );
        return true;
      };

      const handlesDeepLink = (value: string | undefined) =>
        startProviderAuthHandoff(value) || resumeGithubSignIn(value) || resumeProviderAuth(value);

      const args = yield* HostProcessArguments;
      args.some((value) => handlesDeepLink(value));
      yield* electronApp.on("open-url", (event: { preventDefault: () => void }, url: string) => {
        if (handlesDeepLink(url)) event.preventDefault();
      });
      yield* electronApp.on("second-instance", (_event: unknown, argv: readonly string[]) => {
        if (argv?.some((value) => handlesDeepLink(value))) return;
        void runPromise(
          Effect.gen(function* () {
            const mainWindow = yield* electronWindow.currentMainOrFirst;
            if (Option.isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
          }),
        );
      });
    }).pipe(Effect.withSpan("desktop.deepLinks.configure")),
  });
});

export const layer = Layer.effect(DesktopDeepLinks, make);
