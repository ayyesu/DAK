# Release notes

The desktop update modal's "what's new" content comes from the structured manifest in
`packages/shared/src/release-notes.json` (`RELEASE_NOTES` in
`packages/shared/src/releaseNotes.ts` is that file, validated). Add one entry per
release at the top of the JSON when the release is cut — entries can land on `main`
before the tag, since users fetch them at runtime:

- `version` without the `v` prefix; strictly descending order (enforced by test).
- 1–12 highlights, each `{ kind, title, description? }` where `kind` is one of
  `feature | improvement | fix`. Titles ≤120 chars, descriptions ≤240, plain text only
  (no markup — the modal renders React text, never HTML).

`packages/shared/src/releaseNotes.test.ts` validates the whole manifest in CI, so a
malformed entry fails the build instead of reaching users.

## How the modal loads them

An installed app's _bundled_ manifest can never describe the version it is about to
install (it was built before that release existed), so the modal also fetches the
manifest from `main` at runtime (`desktopUpdateReleaseModal.tsx`), validates it with
the same reader, and caches the last good copy in localStorage. Remote entries win
per version over the bundled seed (`mergeReleaseNotes`).

Fallback order — the modal is never empty or broken:

1. Manifest entries between the installed and target versions.
2. The updater's own release-note strings (from the GitHub release body, normalized
   in `apps/desktop/src/updates/releaseNotes.ts`).
3. Generic copy with a link to the full GitHub release notes.

Agents writing entries: name the user-visible change, not the commit. Prefer one entry
per release with 3–5 highlights grouped by kind over an exhaustive changelog.
