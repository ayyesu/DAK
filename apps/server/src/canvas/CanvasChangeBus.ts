import type { CanvasStreamEvent } from "@dak/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/**
 * The environment-wide fan-out for committed canvas changes. The library store
 * owns the durable document; this bus only carries notifications to MCP callers
 * and live views, so a slow observer cannot block a write.
 */
export class CanvasChangeBus extends Context.Service<
  CanvasChangeBus,
  {
    readonly publish: (change: CanvasStreamEvent) => Effect.Effect<void>;
    readonly changes: Stream.Stream<CanvasStreamEvent, never, Scope.Scope>;
  }
>()("dak/canvas/CanvasChangeBus") {}

export const layer = Layer.effect(
  CanvasChangeBus,
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<CanvasStreamEvent>();
    return CanvasChangeBus.of({
      publish: (change) => PubSub.publish(changes, change),
      get changes() {
        return Stream.fromPubSub(changes);
      },
    });
  }),
);
