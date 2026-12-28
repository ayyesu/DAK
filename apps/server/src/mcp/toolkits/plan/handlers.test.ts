import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  PlanError,
  type PlanProposalChange,
  ProviderInstanceId,
  ThreadId,
} from "@dak/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PlanService from "../../../plans/PlanService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as PlanHandlers from "./handlers.ts";
import { PlanToolkit } from "./tools.ts";

const callerThreadId = ThreadId.make("mcp-plan-thread");
const emptySnapshot = { plan: null, proposals: [], deviations: [] };

const scopeFor = (thread: boolean): McpInvocationContext.McpInvocationScope => {
  const base = {
    environmentId: EnvironmentId.make("environment"),
    requestNamespace: "session",
    client: undefined,
    issuedAt: 0,
    capabilities: new Set(["orchestration" as const]),
  };
  return thread
    ? {
        ...base,
        thread: {
          threadId: callerThreadId,
          providerSessionId: "session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      }
    : { ...base, thread: undefined };
};

const harness = (thread: boolean) => {
  const seen: Array<string> = [];
  const layerDependencies = Layer.mergeAll(
    Layer.succeed(McpInvocationContext.McpInvocationContext, scopeFor(thread)),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: () => Effect.succeed(liveThreadShell(callerThreadId)),
    }),
    Layer.mock(PlanService.PlanService)({
      getForAgent: (id, input) =>
        Effect.sync(
          () => (
            seen.push(`getForAgent:${id}:${input.decisionIds?.join(",") ?? ""}`),
            {
              status: null,
              version: 0,
              goal: null,
              constraints: [],
              nonGoals: [],
              decisions: [],
              rejected: [],
              steps: [],
              stepStates: [],
              proposals: [],
              deviations: [],
            }
          ),
        ),
      propose: (id, change: PlanProposalChange) =>
        change.type === "setGoal" && change.goal === "repeat"
          ? Effect.fail(
              new PlanError({ message: "That proposal was already made.", reason: "duplicate" }),
            )
          : Effect.sync(() => {
              seen.push(`propose:${id}:${change.type}`);
              return {
                proposal: {
                  id: "plan-proposal:1",
                  threadId: id,
                  change,
                  status: "pending" as const,
                  createdAt: "2026-01-01T00:00:00.000Z",
                  resolvedAt: null,
                },
              };
            }),
      startStep: (id, input) =>
        Effect.sync(() => (seen.push(`start:${id}:${input.stepId}`), emptySnapshot)),
      finishStep: (id, input) =>
        Effect.sync(() => (seen.push(`done:${id}:${input.stepId}`), emptySnapshot)),
    }),
  );
  return { seen, layerDependencies };
};

const open = (layerDependencies: ReturnType<typeof harness>["layerDependencies"]) =>
  Effect.gen(function* () {
    const toolkit = yield* PlanToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PlanHandlers.layer).pipe(
          Layer.provide(layerDependencies),
        ),
      ),
    );
    return <Name extends keyof typeof PlanToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
    ) =>
      toolkit
        .handle(name, params)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(layerDependencies));
  });

it.effect("every plan tool acts on the calling thread's own plan", () =>
  Effect.gen(function* () {
    const { seen, layerDependencies } = harness(true);
    const call = yield* open(layerDependencies);
    yield* call("dak_plan_get", { decisionIds: ["D-1"] });
    yield* call("dak_plan_propose", { change: { type: "setGoal", goal: "Ship it" } });
    yield* call("dak_plan_step_start", { stepId: "S-1" });
    yield* call("dak_plan_step_done", { stepId: "S-1", evidence: "tests pass" });
    expect(seen).toEqual([
      `getForAgent:${callerThreadId}:D-1`,
      `propose:${callerThreadId}:setGoal`,
      `start:${callerThreadId}:S-1`,
      `getForAgent:${callerThreadId}:`,
      `done:${callerThreadId}:S-1`,
      `getForAgent:${callerThreadId}:`,
    ]);
  }),
);

it.effect("a refused proposal reaches the agent as an invalid request with the reason", () =>
  Effect.gen(function* () {
    const { layerDependencies } = harness(true);
    const call = yield* open(layerDependencies);
    const failure = yield* call("dak_plan_propose", {
      change: { type: "setGoal", goal: "repeat" },
    }).pipe(Effect.flip);
    expect(failure).toMatchObject({
      code: "invalid_request",
      message: "That proposal was already made.",
    });
  }),
);

it.effect("a caller that is not a DAK thread has no plan to act on", () =>
  Effect.gen(function* () {
    const { seen, layerDependencies } = harness(false);
    const call = yield* open(layerDependencies);
    yield* call("dak_plan_propose", { change: { type: "setGoal", goal: "Ship it" } }).pipe(
      Effect.flip,
    );
    yield* call("dak_plan_get", {} as never).pipe(Effect.flip);
    expect(seen).toEqual([]);
  }),
);
