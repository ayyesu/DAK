# Release notes

The desktop update modal's "what's new" content comes from the bundled manifest in
`packages/shared/src/releaseNotes.ts` (`RELEASE_NOTES`, newest first). Add one entry per
release when the release is cut:

- `version` without the `v` prefix; strictly descending order (enforced by test).
- 1–12 highlights, each `{ kind, title, description? }` where `kind` is one of
  `feature | improvement | fix`. Titles ≤120 chars, descriptions ≤240, plain text only
  (no markup — the modal renders React text, never HTML).

`packages/shared/src/releaseNotes.test.ts` validates the whole manifest in CI, so a
malformed entry fails the build instead of reaching users. The modal falls back in
order: manifest entries between the installed and target versions → the updater's own
release-note strings → generic copy with a link to the GitHub release. A version with
no manifest entry therefore still gets a sane modal, never an empty or broken one.

Agents writing entries: name the user-visible change, not the commit. Prefer one entry
per release with 3–5 highlights grouped by kind over an exhaustive changelog.
