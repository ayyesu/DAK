import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * A thread plan is the curated record of what the user and the agent agreed
 * while planning. Only conclusions enter it, and only after the user accepts
 * them. Once approved it is frozen as a version, and every execution turn
 * carries it, so the agent follows what was decided instead of re-deriving it.
 *
 * `drafting`: the plan is being built and the agent proposes changes.
 * `approved`: a version is frozen and no step has started.
 * `executing`: at least one step has started.
 * `completed`: every step is done or skipped, or the user closed the plan.
 */
export const PlanStatus = Schema.Literals(["drafting", "approved", "executing", "completed"]);
export type PlanStatus = typeof PlanStatus.Type;

const PlanText = TrimmedNonEmptyString.check(Schema.isMaxLength(2_000));
const PlanShortText = TrimmedNonEmptyString.check(Schema.isMaxLength(300));

/** `hard` decisions are followed exactly; `soft` ones are preferences the agent may adapt. */
export const PlanDecisionStrength = Schema.Literals(["hard", "soft"]);
export type PlanDecisionStrength = typeof PlanDecisionStrength.Type;

/** What a proposed decision must carry: the principle gate is enforced by the shape. */
export const PlanDecisionDraft = Schema.Struct({
  text: PlanText.annotate({ description: "The decision, stated as a rule the agent can follow." }),
  rationale: PlanText.annotate({ description: "Why this is the right approach for this project." }),
  principles: Schema.Array(PlanShortText)
    .check(Schema.isMinLength(1), Schema.isMaxLength(6))
    .annotate({
      description:
        "Engineering principles the decision serves, such as single responsibility, idempotency, least privilege, reversibility, or testability.",
    }),
  strength: PlanDecisionStrength,
  alternativesConsidered: Schema.Array(PlanText).check(Schema.isMaxLength(6)).annotate({
    description: "Approaches that were weighed and lost. Empty only when there was no real choice.",
  }),
});
export type PlanDecisionDraft = typeof PlanDecisionDraft.Type;

export const PlanDecision = Schema.Struct({
  ...PlanDecisionDraft.fields,
  id: TrimmedNonEmptyString,
  /** The message where the decision was agreed, when the client recorded it. */
  sourceMessageId: Schema.NullOr(TrimmedNonEmptyString),
});
export type PlanDecision = typeof PlanDecision.Type;

/** An alternative that was considered and dropped, so the agent does not revive it. */
export const PlanRejected = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: PlanText,
  reason: PlanText,
});
export type PlanRejected = typeof PlanRejected.Type;

export const PlanCheckType = Schema.Literals(["command", "file", "manual"]);
export type PlanCheckType = typeof PlanCheckType.Type;

/** One acceptance criterion for a step. The agent reports evidence for each. */
export const PlanCheck = Schema.Struct({
  type: PlanCheckType,
  spec: PlanText.annotate({
    description:
      "command: the command to run. file: a path that must exist or change. manual: what a person confirms.",
  }),
});
export type PlanCheck = typeof PlanCheck.Type;

export const PlanStepDraft = Schema.Struct({
  title: PlanShortText,
  description: PlanText,
  decisionRefs: Schema.Array(TrimmedNonEmptyString).annotate({
    description: "Ids of the decisions this step must honor.",
  }),
  scope: Schema.Array(PlanShortText)
    .check(Schema.isMaxLength(40))
    .annotate({ description: "Path globs this step may change. Empty means unscoped." }),
  checks: Schema.Array(PlanCheck).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  dependsOn: Schema.Array(TrimmedNonEmptyString).annotate({
    description: "Ids of steps that must finish first.",
  }),
});
export type PlanStepDraft = typeof PlanStepDraft.Type;

export const PlanStep = Schema.Struct({ ...PlanStepDraft.fields, id: TrimmedNonEmptyString });
export type PlanStep = typeof PlanStep.Type;

export const PlanQuestion = Schema.Struct({ id: TrimmedNonEmptyString, text: PlanText });
export type PlanQuestion = typeof PlanQuestion.Type;

/** What a version freezes. Execution progress lives beside it, never inside it. */
export const PlanContent = Schema.Struct({
  goal: Schema.NullOr(PlanText),
  nonGoals: Schema.Array(PlanText),
  constraints: Schema.Array(PlanText),
  decisions: Schema.Array(PlanDecision),
  rejected: Schema.Array(PlanRejected),
  steps: Schema.Array(PlanStep),
  openQuestions: Schema.Array(PlanQuestion),
});
export type PlanContent = typeof PlanContent.Type;

export const PlanStepStatus = Schema.Literals(["pending", "running", "done", "skipped"]);
export type PlanStepStatus = typeof PlanStepStatus.Type;

export const PlanStepState = Schema.Struct({
  stepId: TrimmedNonEmptyString,
  status: PlanStepStatus,
  /** What the agent reported as proof per check; never inferred. */
  evidence: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
});
export type PlanStepState = typeof PlanStepState.Type;

export const Plan = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  status: PlanStatus,
  /** Bumped on every draft change. Edits carry the revision they were made against. */
  rev: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** The frozen version execution follows. 0 until the first approval. */
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Identifies the frozen version in the context the agent receives. */
  versionHash: Schema.NullOr(Schema.String),
  content: PlanContent,
  stepStates: Schema.Array(PlanStepState),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  approvedAt: Schema.NullOr(IsoDateTime),
});
export type Plan = typeof Plan.Type;

/**
 * A change the agent proposes. It is applied only when the user accepts it.
 * Each variant adds or resolves one thing; direct edits go through `plans.edit`.
 */
export const PlanProposalChange = Schema.Union([
  Schema.Struct({ type: Schema.Literal("setGoal"), goal: PlanText }),
  Schema.Struct({ type: Schema.Literal("addNonGoal"), text: PlanText }),
  Schema.Struct({ type: Schema.Literal("addConstraint"), text: PlanText }),
  Schema.Struct({ type: Schema.Literal("addDecision"), decision: PlanDecisionDraft }),
  Schema.Struct({ type: Schema.Literal("addRejected"), text: PlanText, reason: PlanText }),
  Schema.Struct({ type: Schema.Literal("addStep"), step: PlanStepDraft }),
  Schema.Struct({ type: Schema.Literal("addQuestion"), text: PlanText }),
  Schema.Struct({ type: Schema.Literal("resolveQuestion"), questionId: TrimmedNonEmptyString }),
]);
export type PlanProposalChange = typeof PlanProposalChange.Type;

export const PlanProposalStatus = Schema.Literals(["pending", "accepted", "dismissed"]);
export type PlanProposalStatus = typeof PlanProposalStatus.Type;

export const PlanProposal = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: ThreadId,
  change: PlanProposalChange,
  status: PlanProposalStatus,
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type PlanProposal = typeof PlanProposal.Type;

export const PlanDeviationStatus = Schema.Literals(["pending", "approved", "rejected"]);
export type PlanDeviationStatus = typeof PlanDeviationStatus.Type;

/**
 * The agent asking to depart from the approved version. The run does not
 * silently diverge: the user approves, which can mint a new version, or
 * rejects, and the agent finds another way inside the plan.
 */
export const PlanDeviation = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: ThreadId,
  stepId: Schema.NullOr(TrimmedNonEmptyString),
  /** The version the deviation was raised against. */
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  summary: PlanText,
  proposedChange: PlanText,
  affectsDecisionIds: Schema.Array(TrimmedNonEmptyString),
  status: PlanDeviationStatus,
  resolutionNote: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type PlanDeviation = typeof PlanDeviation.Type;

/** Everything a client needs to render one thread's plan. */
export const PlanSnapshot = Schema.Struct({
  plan: Schema.NullOr(Plan),
  /** Pending proposals only; resolved ones are history, not state. */
  proposals: Schema.Array(PlanProposal),
  /** Pending deviations only. */
  deviations: Schema.Array(PlanDeviation),
});
export type PlanSnapshot = typeof PlanSnapshot.Type;

export const PlanThreadInput = Schema.Struct({ threadId: ThreadId });
export type PlanThreadInput = typeof PlanThreadInput.Type;

/**
 * `projectId` lets a plan start before its thread exists: a new thread is
 * created by its first message, and the plan must already be there so that
 * message carries the planning instructions. Without it the thread must exist.
 */
export const PlanStartInput = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.optional(ProjectId),
});
export type PlanStartInput = typeof PlanStartInput.Type;

export const PlanResolveProposalInput = Schema.Struct({
  threadId: ThreadId,
  proposalId: TrimmedNonEmptyString,
  resolution: Schema.Literals(["accept", "dismiss"]),
});
export type PlanResolveProposalInput = typeof PlanResolveProposalInput.Type;

/** Replaces the draft. `expectedRev` makes a stale write fail instead of overwriting. */
export const PlanEditInput = Schema.Struct({
  threadId: ThreadId,
  expectedRev: Schema.Int,
  content: PlanContent,
});
export type PlanEditInput = typeof PlanEditInput.Type;

export const PlanApproveInput = Schema.Struct({
  threadId: ThreadId,
  expectedRev: Schema.Int,
});
export type PlanApproveInput = typeof PlanApproveInput.Type;

export const PlanReviseInput = PlanThreadInput;
export type PlanReviseInput = typeof PlanReviseInput.Type;

export const PlanCompleteInput = PlanThreadInput;
export type PlanCompleteInput = typeof PlanCompleteInput.Type;

export const PlanDiscardInput = PlanThreadInput;
export type PlanDiscardInput = typeof PlanDiscardInput.Type;

/** The user's controls over a step: skip one, or put a finished or skipped one back. */
export const PlanStepControlInput = Schema.Struct({
  threadId: ThreadId,
  stepId: TrimmedNonEmptyString,
  action: Schema.Literals(["skip", "reset"]),
});
export type PlanStepControlInput = typeof PlanStepControlInput.Type;

export const PlanResolveDeviationInput = Schema.Struct({
  threadId: ThreadId,
  deviationId: TrimmedNonEmptyString,
  resolution: Schema.Literals(["approve", "reject"]),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  /** A revised plan. Approving with one mints the next version; without one it is a one-time waiver. */
  content: Schema.optional(PlanContent),
});
export type PlanResolveDeviationInput = typeof PlanResolveDeviationInput.Type;

/** Agent-side inputs. The thread is the caller's own, so none of them name it. */
export const PlanProposeInput = Schema.Struct({ change: PlanProposalChange });
export type PlanProposeInput = typeof PlanProposeInput.Type;

export const PlanProposeResult = Schema.Struct({ proposal: PlanProposal });
export type PlanProposeResult = typeof PlanProposeResult.Type;

export const PlanRequestDeviationInput = Schema.Struct({
  stepId: Schema.optional(TrimmedNonEmptyString),
  summary: PlanText.annotate({ description: "What blocked the step as written." }),
  proposedChange: PlanText.annotate({ description: "What the agent proposes to do instead." }),
  affectsDecisionIds: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type PlanRequestDeviationInput = typeof PlanRequestDeviationInput.Type;

export const PlanRequestDeviationResult = Schema.Struct({ deviation: PlanDeviation });
export type PlanRequestDeviationResult = typeof PlanRequestDeviationResult.Type;

export const PlanStepStartInput = Schema.Struct({ stepId: TrimmedNonEmptyString });
export type PlanStepStartInput = typeof PlanStepStartInput.Type;

export const PlanStepDoneInput = Schema.Struct({
  stepId: TrimmedNonEmptyString,
  evidence: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)).annotate({
    description:
      "Proof for each of the step's checks: what was run or inspected and what it showed.",
  }),
});
export type PlanStepDoneInput = typeof PlanStepDoneInput.Type;

export const PlanMutationResult = Schema.Struct({ snapshot: PlanSnapshot });
export type PlanMutationResult = typeof PlanMutationResult.Type;

export const PlanErrorReason = Schema.Literals([
  "not_found",
  "conflict",
  "invalid",
  "state",
  "budget",
  "duplicate",
  "internal",
]);
export type PlanErrorReason = typeof PlanErrorReason.Type;

export class PlanError extends Schema.TaggedError<PlanError>()("PlanError", {
  message: Schema.String,
  reason: PlanErrorReason,
  threadId: Schema.optional(ThreadId),
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Tokens (estimated as characters over four) the always-present part of an
 * approved plan may take in the agent's context. Approval refuses a plan over
 * this instead of truncating it silently; the planning context and the plan
 * panel surface the usage before approval, so the limit is never a surprise.
 */
export const PLAN_STABLE_BLOCK_TOKEN_BUDGET = 1_500;
/** The same for the block describing the current step. Longer text is cut. */
export const PLAN_STEP_BLOCK_TOKEN_BUDGET = 400;

/**
 * The always-present part of an approved plan. It carries nothing that changes
 * while steps run, so its text is identical on every turn of a version and a
 * provider's prompt cache keeps hitting it. Lives with the contracts because
 * the server sends it and the client budgets against it: one rendering, so the
 * estimate can never drift from what the agent actually receives.
 */
export function renderPlanStableBlock(input: {
  readonly version: number;
  readonly hash: string;
  readonly content: PlanContent;
}): string {
  const { content } = input;
  const lines: Array<string> = [
    `<thread-plan version="${input.version}" hash="${input.hash}">`,
    "This thread follows an approved plan. Follow it exactly. If a step cannot be done as written, or a decision turns out to be wrong, call dak_plan_request_deviation and stop work on that step. Do not work around the plan or bring back a rejected approach.",
  ];
  if (content.goal !== null) lines.push(`Goal: ${content.goal}`);
  if (content.nonGoals.length > 0) {
    lines.push("Non-goals:", ...content.nonGoals.map((text) => `- ${text}`));
  }
  if (content.constraints.length > 0) {
    lines.push("Constraints:", ...content.constraints.map((text) => `- ${text}`));
  }
  const hard = content.decisions.filter((decision) => decision.strength === "hard");
  if (hard.length > 0) {
    lines.push(
      "Decisions to follow exactly:",
      ...hard.map((decision) => `- ${decision.id}: ${decision.text} (why: ${decision.rationale})`),
    );
  }
  if (content.rejected.length > 0) {
    lines.push(
      "Rejected, do not use:",
      ...content.rejected.map((entry) => `- ${entry.id}: ${entry.text} (${entry.reason})`),
    );
  }
  lines.push(
    "Steps, in order:",
    ...content.steps.map((step) => `- ${step.id}: ${step.title}`),
    "Call dak_plan_get for any step's full detail.",
    "</thread-plan>",
  );
  return lines.join("\n");
}

const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** Tokens the stable block takes; approval refuses a plan over the budget. */
export function estimatePlanStableBlockTokens(content: PlanContent): number {
  return estimateTokens(renderPlanStableBlock({ version: 1, hash: "000000000000", content }));
}

/** The content sections of the stable block, estimated the same way as the whole. */
function planStableBlockSections(
  content: PlanContent,
): ReadonlyArray<{ readonly label: string; readonly tokens: number }> {
  const sections: Array<{ readonly label: string; readonly lines: ReadonlyArray<string> }> = [
    {
      label: "goal",
      lines: content.goal === null ? [] : [`Goal: ${content.goal}`],
    },
    {
      label: "non-goals",
      lines:
        content.nonGoals.length === 0
          ? []
          : ["Non-goals:", ...content.nonGoals.map((text) => `- ${text}`)],
    },
    {
      label: "constraints",
      lines:
        content.constraints.length === 0
          ? []
          : ["Constraints:", ...content.constraints.map((text) => `- ${text}`)],
    },
    {
      label: "hard decisions",
      lines: content.decisions
        .filter((decision) => decision.strength === "hard")
        .flatMap((decision, index) => [
          ...(index === 0 ? ["Decisions to follow exactly:"] : []),
          `- ${decision.id}: ${decision.text} (why: ${decision.rationale})`,
        ]),
    },
    {
      label: "rejected alternatives",
      lines:
        content.rejected.length === 0
          ? []
          : [
              "Rejected, do not use:",
              ...content.rejected.map((entry) => `- ${entry.id}: ${entry.text} (${entry.reason})`),
            ],
    },
    {
      label: "step titles",
      lines: ["Steps, in order:", ...content.steps.map((step) => `- ${step.id}: ${step.title}`)],
    },
  ];
  return sections
    .filter((section) => section.lines.length > 0)
    .map((section) => ({ label: section.label, tokens: estimateTokens(section.lines.join("\n")) }));
}

/**
 * Why a plan cannot be approved yet, naming the parts that spend the budget so
 * the fix is obvious. Null while the plan fits.
 */
export function planContextBudgetProblem(content: PlanContent): string | null {
  const tokens = estimatePlanStableBlockTokens(content);
  if (tokens <= PLAN_STABLE_BLOCK_TOKEN_BUDGET) return null;
  const biggest = planStableBlockSections(content)
    .slice()
    .sort((left, right) => right.tokens - left.tokens)
    .slice(0, 3)
    .map((section) => `${section.label} (${section.tokens})`)
    .join(", ");
  return `The plan takes about ${tokens} tokens of the agent's context on every turn, over the ${PLAN_STABLE_BLOCK_TOKEN_BUDGET} allowed. Biggest parts: ${biggest}. Shorten the biggest parts, or make a hard decision soft — soft decisions only appear on the steps that use them.`;
}
