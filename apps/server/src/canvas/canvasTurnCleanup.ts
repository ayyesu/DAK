// @effect-diagnostics nodeBuiltinImport:off -- Canvas activity lives in the server state directory.
import type { OrchestrationV2DomainEvent, ThreadId } from "@dak/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";

const TERMINAL_RUN_STATUSES = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** A terminal run is the agent's turn ending, even when no checkpoint follows. */
export const canvasTurnEndedThread = (event: OrchestrationV2DomainEvent): ThreadId | null =>
  event.type === "run.updated" && TERMINAL_RUN_STATUSES.has(event.payload.status)
    ? event.threadId
    : null;

export const endCanvasAgentTurn = (stateDir: string, threadId: ThreadId): Effect.Effect<number> =>
  Effect.sync(() => makeCanvasLibraryStore(stateDir).endAgentActivity(threadId));

/**
 * Drop live agent badges when a run settles. Selection is user intent and has
 * its own TTL, so it deliberately survives the turn.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        const threadId = canvasTurnEndedThread(event);
        if (threadId === null) return Effect.void;
        return endCanvasAgentTurn(config.stateDir, threadId).pipe(
          Effect.asVoid,
          Effect.ignoreCause,
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Canvas turn cleanup event stream failed", { cause }),
        ),
      ),
    );
  }),
);
