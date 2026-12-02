# Context delivery

A person can add context to an agent while it works, from three places, without taking the turn
away from it: the thread composer, the canvas (an input over the canvas), and a goal card. All
three are a message to the thread the agent is running in. A canvas's chat and a goal's turns are
ordinary threads, so there is no canvas or goal protocol and nothing to keep in sync.

## The `context` delivery intent

`message.dispatch` carries a `deliveryIntent` that the server resolves under the thread's dispatch
lock (`resolveMessageDispatchIntent` in `CommandPolicy.ts`). None of the older intents fit:

- `steer` is forced to `steer_active`. On a provider that cannot take a message mid-turn the
  command is refused ("Stop it first, then send the message"), so the person's text is lost.
- `restart` interrupts the run, which is the opposite of not disturbing it.
- `auto` falls through to `restart_active` for a provider that can neither steer nor queue.

`context` only ever steers or queues: `steer_active` when the active run's provider reports
`supportsActiveSteering`, otherwise `queue_after_active`. With no active run it starts one, and
during `preparing` or `starting` it queues, like `auto`. It never restarts.

### Provider caveat

A provider with `activeSteeringInterruptsTools` (Claude) cancels pending tool calls before it
reads a steered message. `context` still steers there, because joining the turn is the point and
the turn keeps going. If a surface should never cancel tools, resolve to `queue_after_active` for
those providers in `resolveContextDelivery`. The orchestrator already does this for automatic
wake-ups, so the check has a precedent.

## Version skew

The `contextDelivery` environment capability says the server understands the intent. A server
without it would fail to decode `"context"`, so `startThreadTurn` sends `queue` instead: slower,
never an error. Servers without `serverResolvedCommandContext` resolve from the client's
projection, where `context` becomes steer-or-queue from the provider session's capabilities. Both
fallbacks are covered in `commands.test.ts`.

## Where it is used

- **Shared pieces**: `useSteerAgent(threadRef)` sends the message and reads availability;
  `SteerAgentInput` is the input; `steerAgent.logic.ts` holds the rules (`apps/web/src/components/chat`).
  The input renders only while the thread's runtime is active (`running` or `waiting` join the
  turn, `preparing`, `starting` or `queued` wait behind it), and keeps the typed text if a send fails.
- **Canvas**: `CanvasEditorSurface` takes an `overlay` slot, hidden with the rest of the UI.
  `CanvasWorkView` fills it for the canvas's chat thread.
- **Goal**: `GoalCard` shows the input while the goal is driven (`planning`, `running`, `recovering`,
  `verifying`) and has a thread. It needs the orchestration operate scope, like the composer.
- **Thread composer**: `ChatView` sends Steer as `context`, so Steer on a provider that cannot steer
  waits behind the turn instead of being refused. `Restart` and an explicit queue are unchanged.

Mobile's composer still sends `steer` itself and is not changed here.

## Trap: read thread state from the real atoms

`~/store` (`useStore`) and `~/storeSelectors` are compatibility shims for the ported canvas editor.
Nothing in the app writes to them, so a canvas component that reads a thread's status from there
sees nothing. Use `useThreadShell(ref)` from `state/entities`; its `runtime.status` is what decides
whether an agent is working.
