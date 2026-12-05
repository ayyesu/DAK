import type { DesktopUpdateState } from "@dak/contracts";
import {
  mergeReleaseNotes,
  parseReleaseEntries,
  releaseNotesBetween,
  type ReleaseEntry,
  type ReleaseNoteKind,
} from "@dak/shared/releaseNotes";
import { ArrowRightIcon, BugIcon, ExternalLinkIcon, SparklesIcon, WrenchIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";

import { getDesktopUpdateReleaseUrl } from "./desktopUpdate.logic";
import { Button } from "./ui/button";
import { Dialog, DialogFooter, DialogPanel, DialogPopup } from "./ui/dialog";

/**
 * The pre-install "what's new" modal: shown instead of the native confirm when the
 * user is about to install a downloaded update. Content comes from the validated
 * release manifest (`@dak/shared/releaseNotes`), fetched from `main` at runtime and
 * cached (the bundled seed alone can never describe the version being installed),
 * falling back to the updater's own note strings, then to a generic message with a
 * link — the modal is never empty or broken for a version the manifest doesn't cover.
 */
interface PendingUpdate {
  readonly state: DesktopUpdateState;
  readonly resolve: (confirmed: boolean) => void;
}

const useDesktopUpdateReleaseModalStore = create<{ pending: PendingUpdate | null }>(() => ({
  pending: null,
}));

/** Opens the modal for an install about to happen; resolves true only on "Update". */
export function confirmDesktopUpdate(state: DesktopUpdateState): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const previous = useDesktopUpdateReleaseModalStore.getState().pending;
    previous?.resolve(false);
    useDesktopUpdateReleaseModalStore.setState({ pending: { state, resolve } });
  });
}

const KIND_GROUPS: ReadonlyArray<{
  readonly kind: ReleaseNoteKind;
  readonly title: string;
  readonly Icon: typeof SparklesIcon;
}> = [
  { kind: "feature", title: "New features", Icon: SparklesIcon },
  { kind: "improvement", title: "Improvements", Icon: WrenchIcon },
  { kind: "fix", title: "Fixes", Icon: BugIcon },
];

/**
 * The manifest is fetched from `main` at runtime (and cached): a bundled copy can
 * never describe the version being updated *to*, since it was built before that
 * release existed. Entries are validated with the same reader as the bundled seed,
 * cached only after validation, and every failure falls back silently.
 */
const REMOTE_RELEASE_NOTES_URL =
  "https://raw.githubusercontent.com/ayyesu/DAK/main/packages/shared/src/release-notes.json";
const RELEASE_NOTES_CACHE_KEY = "dak:release-notes:v1";
const REMOTE_MANIFEST_MAX_BYTES = 256 * 1024;

function loadCachedReleaseEntries(): ReadonlyArray<ReleaseEntry> {
  try {
    const raw = localStorage.getItem(RELEASE_NOTES_CACHE_KEY);
    return raw === null ? [] : parseReleaseEntries(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

function ReleaseNotesBody({
  state,
  entries: manifestEntries,
}: {
  state: DesktopUpdateState;
  entries: ReadonlyArray<ReleaseEntry>;
}) {
  const targetVersion = state.downloadedVersion ?? state.availableVersion;
  const entries = targetVersion
    ? releaseNotesBetween(state.currentVersion, targetVersion, manifestEntries)
    : [];
  const items = entries.flatMap((entry) => entry.highlights);

  if (items.length > 0)
    return (
      <div className="space-y-5">
        {KIND_GROUPS.map(({ kind, title, Icon }) => {
          const group = items.filter((item) => item.kind === kind);
          if (group.length === 0) return null;
          return (
            <section key={kind}>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                <Icon className="size-3.5" aria-hidden />
                {title}
              </h3>
              <ul className="space-y-2.5">
                {group.map((item) => (
                  <li key={item.title} className="flex gap-2.5">
                    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{item.title}</span>
                      {item.description ? (
                        <span className="block text-sm text-muted-foreground">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    );

  const fallbackItems = state.releaseNotes.flatMap((note) => note.items);
  if (fallbackItems.length > 0)
    return (
      <section>
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          <SparklesIcon className="size-3.5" aria-hidden />
          What's new
        </h3>
        <ul className="space-y-2.5">
          {fallbackItems.map((item) => (
            <li key={item} className="flex gap-2.5 text-sm">
              <SparklesIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        {state.omittedReleaseCount > 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Plus {state.omittedReleaseCount} more release
            {state.omittedReleaseCount === 1 ? "" : "s"} in this update.
          </p>
        ) : null}
      </section>
    );

  return (
    <p className="text-sm text-muted-foreground">
      This update includes refinements and fixes. View the full release notes for everything that
      changed.
    </p>
  );
}

export function DesktopUpdateReleaseModalHost() {
  const pending = useDesktopUpdateReleaseModalStore((state) => state.pending);
  const [remoteEntries, setRemoteEntries] =
    useState<ReadonlyArray<ReleaseEntry>>(loadCachedReleaseEntries);
  const manifestEntries = mergeReleaseNotes(remoteEntries);

  // Refresh the remote manifest each time the modal opens for an install.
  useEffect(() => {
    if (pending === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    void fetch(REMOTE_RELEASE_NOTES_URL, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const text = await response.text();
        if (text.length > REMOTE_MANIFEST_MAX_BYTES) return;
        const entries = parseReleaseEntries(JSON.parse(text) as unknown);
        if (entries.length === 0) return;
        setRemoteEntries(entries);
        try {
          localStorage.setItem(RELEASE_NOTES_CACHE_KEY, JSON.stringify(entries));
        } catch {
          /* Cache is best-effort; the fetched entries still render this time. */
        }
      })
      .catch(() => undefined)
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pending]);
  const settle = useCallback(
    (confirmed: boolean) => {
      if (!pending) return;
      useDesktopUpdateReleaseModalStore.setState({ pending: null });
      pending.resolve(confirmed);
    },
    [pending],
  );

  const state = pending?.state;
  const targetVersion = state?.downloadedVersion ?? state?.availableVersion;
  const releaseUrl = getDesktopUpdateReleaseUrl(targetVersion ?? null);

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      <DialogPopup className="max-w-xl overflow-hidden">
        <div
          className="flex flex-col items-center px-6 pt-8 pb-6 text-center"
          style={{
            backgroundImage:
              "linear-gradient(160deg, color-mix(in srgb, var(--accent) 55%, var(--card)), var(--card))",
          }}
        >
          <img
            src="/apple-touch-icon.png"
            alt=""
            width={96}
            height={96}
            className="size-24 rounded-3xl shadow-lg ring-1 ring-border"
          />
          <p className="mt-4 text-5xl font-bold tracking-tight text-foreground">DAK</p>
          {state ? (
            <p className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-sm text-muted-foreground">
              <span className="rounded-full bg-background/60 px-2.5 py-0.5 font-medium">
                v{state.currentVersion}
              </span>
              <ArrowRightIcon className="size-3.5" aria-hidden />
              <span className="rounded-full bg-foreground px-2.5 py-0.5 font-semibold text-background">
                v{targetVersion ?? "new"}
              </span>
            </p>
          ) : null}
          <p className="mt-2 text-lg font-semibold text-foreground">A new DAK is ready</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Here's what's new in this version. Installing restarts DAK — any running tasks will be
            interrupted.
          </p>
        </div>
        <DialogPanel className="max-h-[46dvh] overflow-y-auto">
          {state ? <ReleaseNotesBody state={state} entries={manifestEntries} /> : null}
        </DialogPanel>
        <DialogFooter>
          {releaseUrl ? (
            <Button
              variant="ghost"
              className="me-auto"
              onClick={() => window.open(releaseUrl, "_blank", "noopener,noreferrer")}
            >
              <ExternalLinkIcon className="size-3.5" aria-hidden />
              Full release notes
            </Button>
          ) : null}
          <Button
            variant="outline"
            className={releaseUrl ? undefined : "me-auto"}
            onClick={() => settle(false)}
          >
            Later
          </Button>
          <Button onClick={() => settle(true)}>Update &amp; restart</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
