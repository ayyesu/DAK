# Canvas agent cursor

An agent working on a canvas shows as a live pointer (`CanvasAgentCursors`), drawn like a
collaborator's. It is built entirely on the activity event the server already sends, so there is no
new contract, RPC or capability and nothing to negotiate between a new client and an old server.

## What it is driven by

`CanvasStreamEvent` `activity` events carry `threadId`, `kind` (`read`, `write`, `edit`, `delete`)
and the layers touched. `useCanvasActivityStore.layers` keeps the latest entry per page, frame and
layer, stamped with the client's arrival time. The cursor and the reveal flashes both read that store,
so they agree on what happened.

The cursor moves **after** each tool call, because that is when the event is sent. It shows what the
agent does, not what it is about to do. A read followed by an edit therefore moves it twice, which
reads as natural. Showing intent before the edit would need the server to emit an event at the start
of a tool call; do that in `designCanvasLayers`, not by faking motion on the client.

## Decisions

- **Imperative, outside React.** Pointers are DOM nodes added to a layer over the canvas and moved by
  setting two CSS variables, `--agent-x` and `--agent-y` (canvas units). Position is
  `calc(var(--canvas-x) + var(--agent-x) * 1px * var(--canvas-zoom))`, so panning and zooming move a
  resting pointer in step with the content. Do **not** animate `left` or `top` with a CSS transition:
  the camera variables feed the same expression, so a pan would lag behind the canvas.
- **A glide is a requestAnimationFrame tween** along a shallow arc (`arcPoint`), over 220 to 800 ms by
  distance (`hopDuration`). Pure rules live in `canvasAgentCursor.logic.ts`.
- **A burst is thinned.** One event can touch many layers. The pointer visits at most six, ending on
  the last, and at most twelve wait in the queue, so it never falls behind a fast agent.
- **A pointer rests where the agent worked**: the middle of a layer, or near the corner of a whole frame
  (a frame-level event, which can be huge). A deleted layer uses `removedLayerRect`, the box
  remembered before the update dropped it.
- **Presence ends with the turn.** After its last hop a pointer lingers 0.8 to 3 s (the rest of its
  activity lease), then fades over 400 ms and its node is removed. An `ended` event drops the agent's
  entries, so the next store update starts the fade.
- **The page is an effect dependency.** Switching pages re-runs the effect, which clears pointers and
  snapshots what the page already shows. Detecting the change inside the store listener instead would
  swallow the first event on the new page.
- **Several agents** get a number and a hue in the order they first appear on the page
  (`agentHue`, applied as a CSS `hue-rotate`). Names come from `resolveName` when given, otherwise
  "Agent", "Agent 2".
- **The preference is remembered** (`dak:canvas-agent-cursors`), unlike the session-only comments toggle,
  because presence is a taste. The pointer is hidden with `uiHidden`.
- **Reduced motion** jumps instead of gliding and skips the ripple, but keeps the presence.

## Limits

- The store keeps one entry per layer, so two agents touching the same layer in the same millisecond
  show one pointer move. Different layers are independent.
- `ended` is how the store learns a turn is over. A pointer for an agent that dies without sending it
  fades when its lease expires.

## Trap: the canvas tokens were never defined

The ported editor reads `--canvas-agent`, `--canvas-accent`, `--canvas-backdrop`, `--canvas-hover`,
`--canvas-drop`, `--canvas-chip`, `--canvas-measure` and `--canvas-comment-cursor`, and the outline and
the rain name the keyframes `canvas-agent-pulse` and `canvas-agent-rain`. None were defined anywhere in
`apps/web`. An unset `var()` makes the property invalid: the agent outline fell back to the text colour,
the rain dots were invisible and still, and every other token was in the same state.

`index.css` defines `--canvas-agent` (light and dark) and both keyframes, and now every other token the
editor reads (`--canvas-accent`, `-hover`, `-drop`, `-measure`, `-chip*`, `-backdrop`,
`-comment-cursor`), plus the `--color-background-button-secondary*` and
`--color-text-foreground-secondary` names the editor and library were ported with. Everything but
`--canvas-backdrop` is theme-independent on purpose: it is drawn over the user's frame content.
`canvasTokens.test.ts` fails when the editor reads a token that nothing defines.
