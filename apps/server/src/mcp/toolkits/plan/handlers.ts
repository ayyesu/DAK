import { OrchestratorMcpFailure, type PlanError, type PlanSnapshot } from "@dak/contracts";
import * as Effect from "effect/Effect";

import { approvedPhaseOf, currentStep } from "../../../plans/PlanLogic.ts";
import * as PlanService from "../../../plans/PlanService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { PlanToolkit } from "./tools.ts";

// A refused plan call tells the agent what to fix, the way a bad argument does.
const planFailure = (error: PlanError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

/** The plan tools only ever touch the calling thread's own plan. */
const callerThreadId = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "Plan tools");
  return thread.threadId;
});

const make = Effect.gen(function* () {
  const plans = yield* PlanService.PlanService;
  // Step transitions return a slice — the step itself, its decisions, and the
  // next step — instead of the whole-plan snapshot the service returns for the UI.
  const sliceForStep = (snapshot: PlanSnapshot, stepId: string) =>
    Effect.gen(function* () {
      const plan = snapshot.plan;
      const next =
        plan === null ? null : currentStep(plan.content, plan.stepStates, approvedPhaseOf(plan));
      const stepIds = Array.from(
        new Set([stepId, ...(next !== null && next.id !== stepId ? [next.id] : [])]),
      );
      const decisionIds = Array.from(
        new Set(
          stepIds.flatMap(
            (id) => plan?.content.steps.find((step) => step.id === id)?.decisionRefs ?? [],
          ),
        ),
      );
      return yield* plans.getForAgent(yield* callerThreadId, { stepIds, decisionIds });
    });
  return {
    dak_plan_get: McpToolAccess.readsAsCaller((input) =>
      Effect.gen(function* () {
        return yield* plans.getForAgent(yield* callerThreadId, input);
      }).pipe(
        Effect.mapError((error) => (error._tag === "PlanError" ? planFailure(error) : error)),
      ),
    ),
    dak_plan_propose: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        return yield* plans.propose(yield* callerThreadId, input.change);
      }).pipe(
        Effect.mapError((error) => (error._tag === "PlanError" ? planFailure(error) : error)),
      ),
    ),
    dak_plan_request_deviation: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const deviation = yield* plans.requestDeviation(yield* callerThreadId, input);
        return { deviation };
      }).pipe(
        Effect.mapError((error) => (error._tag === "PlanError" ? planFailure(error) : error)),
      ),
    ),
    dak_plan_step_start: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const snapshot = yield* plans.startStep(yield* callerThreadId, input);
        return yield* sliceForStep(snapshot, input.stepId);
      }).pipe(
        Effect.mapError((error) => (error._tag === "PlanError" ? planFailure(error) : error)),
      ),
    ),
    dak_plan_step_done: McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const snapshot = yield* plans.finishStep(yield* callerThreadId, input);
        return yield* sliceForStep(snapshot, input.stepId);
      }).pipe(
        Effect.mapError((error) => (error._tag === "PlanError" ? planFailure(error) : error)),
      ),
    ),
  } satisfies McpToolAccess.Handlers<typeof PlanToolkit.tools>;
});

export const layer = McpToolAccess.toLayer(PlanToolkit, make);
