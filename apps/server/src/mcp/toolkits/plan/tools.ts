import {
  OrchestratorMcpFailure,
  PlanGetInput,
  PlanGetResult,
  PlanProposeInput,
  PlanProposeResult,
  PlanRequestDeviationInput,
  PlanRequestDeviationResult,
  PlanStepDoneInput,
  PlanStepStartInput,
} from "@dak/contracts";
import { Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PlanService from "../../../plans/PlanService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  PlanService.PlanService,
];

const PlanGetTool = Tool.make("dak_plan_get", {
  description:
    "Read the parts of this thread's plan you need, selected by id from the plan index in your context: pass decisionIds and/or stepIds for their full text, checks, and progress. With no ids it returns only the goal, constraints, non-goals, and any proposals or deviation requests still waiting for the user — the plan is never dumped in full, and retrieved text enters your context, so ask narrowly. Set includeRejected to see the rejected approaches.",
  parameters: PlanGetInput,
  success: PlanGetResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const PlanProposeTool = Tool.make("dak_plan_propose", {
  description:
    "While this thread is planning, propose one conclusion for the user to accept into the plan: a goal, constraint, non-goal, decision, rejected approach, step, or open question. Nothing is saved until the user accepts it. Propose only what the user agreed to or clearly leaned toward, never an idea still being explored. A decision needs its rationale, the engineering principles it serves, and the alternatives it beat. The call fails with the reason if the proposal repeats something in the plan, was dismissed before, or revives a rejected approach. Approved plans are retrieved on demand rather than sent in full each turn, but retrieved text still enters your context — keep decisions concise and put detail in step descriptions. Proposals can also edit or remove an accepted decision, step, rejected alternative, or list item by id when the plan needs repair.",
  parameters: PlanProposeInput,
  success: PlanProposeResult,
  failure: OrchestratorMcpFailure,
  dependencies,
}).annotate(Tool.Destructive, false);

const PlanRequestDeviationTool = Tool.make("dak_plan_request_deviation", {
  description:
    "While following an approved plan, ask the user to depart from it when a step cannot be done as written or a decision turns out to be wrong. Describe what blocked you and what you propose instead, then stop work on the affected step until the user answers. Never work around the plan or bring back a rejected approach on your own.",
  parameters: PlanRequestDeviationInput,
  success: PlanRequestDeviationResult,
  failure: OrchestratorMcpFailure,
  dependencies,
}).annotate(Tool.Destructive, false);

const PlanStepStartTool = Tool.make("dak_plan_step_start", {
  description:
    "Mark a plan step as started. Call it before changing files for that step. Only one step runs at a time, and a step cannot start until the steps it depends on are finished. Returns the started step, its decisions, and the next step.",
  parameters: PlanStepStartInput,
  success: PlanGetResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const PlanStepDoneTool = Tool.make("dak_plan_step_done", {
  description:
    "Mark the running plan step finished. Pass evidence for every one of the step's checks: what you ran or inspected and what it showed. Do not call it until every check has been done. The server runs command and file checks itself and refuses completion when they fail. Returns the finished step with its server-run check results, its decisions, and the next step.",
  parameters: PlanStepDoneInput,
  success: PlanGetResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const PlanToolkit = Toolkit.make(
  PlanGetTool,
  PlanProposeTool,
  PlanRequestDeviationTool,
  PlanStepStartTool,
  PlanStepDoneTool,
);
