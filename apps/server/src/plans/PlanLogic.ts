// @effect-diagnostics nodeBuiltinImport:off - Effect has no incremental digest.
import { createHash } from "node:crypto";

import {
  PLAN_STABLE_BLOCK_TOKEN_BUDGET,
  PLAN_STEP_BLOCK_TOKEN_BUDGET,
  type PlanContent,
  type PlanErrorReason,
  type PlanProposalChange,
  type PlanStep,
  type PlanStepState,
} from "@dak/contracts";

/**
 * Everything about a plan that needs no database or clock: how a proposed
 * change applies, what an approval requires, what the agent is told, and which
 * step is next. The service only persists what these functions decide.
 */

export type PlanLogicResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: PlanErrorReason; readonly message: string };

const ok = <A>(value: A): PlanLogicResult<A> => ({ ok: true, value });
const fail = (reason: PlanErrorReason, message: string): PlanLogicResult<never> => ({
  ok: false,
  reason,
  message,
});

export const emptyPlanContent: PlanContent = {
  goal: null,
  nonGoals: [],
  constraints: [],
  decisions: [],
  rejected: [],
  steps: [],
  openQuestions: [],
};

/** Two texts that differ only in case, spacing or closing punctuation are the same statement. */
export function normalizePlanText(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/[.!?;:,]+$/, "");
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Ids count up per prefix and are never reused while the item they named exists. */
export function nextPlanId(prefix: string, existing: ReadonlyArray<string>): string {
  let highest = 0;
  for (const id of existing) {
    const match = /^[A-Z]+-(\d+)$/.exec(id);
    if (match !== null && id.startsWith(`${prefix}-`))
      highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}-${highest + 1}`;
}

const containsText = (items: ReadonlyArray<string>, text: string) => {
  const wanted = normalizePlanText(text);
  return items.some((item) => normalizePlanText(item) === wanted);
};

/**
 * Applies one proposed change to a draft.
 *
 * Duplicate and conflict checks are deterministic text comparisons, not model
 * judgment: the plan never takes a decision that restates an existing one, or
 * one the user already rejected. The agent gets the reason back and can fix
 * its proposal, so the user never reviews a card the server could have refused.
 */
export function applyPlanChange(
  content: PlanContent,
  change: PlanProposalChange,
): PlanLogicResult<PlanContent> {
  switch (change.type) {
    case "setGoal":
      return ok({ ...content, goal: change.goal });
    case "addNonGoal":
      if (containsText(content.nonGoals, change.text)) {
        return fail("duplicate", "That non-goal is already in the plan.");
      }
      return ok({ ...content, nonGoals: [...content.nonGoals, change.text] });
    case "addConstraint":
      if (containsText(content.constraints, change.text)) {
        return fail("duplicate", "That constraint is already in the plan.");
      }
      return ok({ ...content, constraints: [...content.constraints, change.text] });
    case "addDecision": {
      const { decision } = change;
      if (
        containsText(
          content.decisions.map((entry) => entry.text),
          decision.text,
        )
      ) {
        return fail("duplicate", "A decision with the same text is already in the plan.");
      }
      const revived = content.rejected.find(
        (entry) => normalizePlanText(entry.text) === normalizePlanText(decision.text),
      );
      if (revived !== undefined) {
        return fail(
          "conflict",
          `${revived.id} already rejected this approach: ${revived.reason} Propose something different, or ask the user to reconsider ${revived.id}.`,
        );
      }
      return ok({
        ...content,
        decisions: [
          ...content.decisions,
          {
            ...decision,
            id: nextPlanId(
              "D",
              content.decisions.map((entry) => entry.id),
            ),
            sourceMessageId: null,
          },
        ],
      });
    }
    case "addRejected": {
      if (
        containsText(
          content.rejected.map((entry) => entry.text),
          change.text,
        )
      ) {
        return fail("duplicate", "That alternative is already marked as rejected.");
      }
      const adopted = content.decisions.find(
        (entry) => normalizePlanText(entry.text) === normalizePlanText(change.text),
      );
      if (adopted !== undefined) {
        return fail(
          "conflict",
          `${adopted.id} adopts this approach. Remove that decision first, or propose a different rejection.`,
        );
      }
      return ok({
        ...content,
        rejected: [
          ...content.rejected,
          {
            id: nextPlanId(
              "R",
              content.rejected.map((entry) => entry.id),
            ),
            text: change.text,
            reason: change.reason,
          },
        ],
      });
    }
    case "addStep": {
      const { step } = change;
      const stepIds = new Set(content.steps.map((entry) => entry.id));
      const decisionIds = new Set(content.decisions.map((entry) => entry.id));
      const unknownDecision = step.decisionRefs.find((id) => !decisionIds.has(id));
      if (unknownDecision !== undefined) {
        return fail("invalid", `The step refers to ${unknownDecision}, which is not a decision.`);
      }
      const unknownDependency = step.dependsOn.find((id) => !stepIds.has(id));
      if (unknownDependency !== undefined) {
        return fail(
          "invalid",
          `The step depends on ${unknownDependency}, which is not a step yet. Propose that step first.`,
        );
      }
      if (
        containsText(
          content.steps.map((entry) => entry.title),
          step.title,
        )
      ) {
        return fail("duplicate", "A step with the same title is already in the plan.");
      }
      return ok({
        ...content,
        steps: [
          ...content.steps,
          {
            ...step,
            id: nextPlanId(
              "S",
              content.steps.map((entry) => entry.id),
            ),
          },
        ],
      });
    }
    case "addQuestion":
      if (
        containsText(
          content.openQuestions.map((entry) => entry.text),
          change.text,
        )
      ) {
        return fail("duplicate", "That question is already open.");
      }
      return ok({
        ...content,
        openQuestions: [
          ...content.openQuestions,
          {
            id: nextPlanId(
              "Q",
              content.openQuestions.map((entry) => entry.id),
            ),
            text: change.text,
          },
        ],
      });
    case "resolveQuestion":
      if (!content.openQuestions.some((entry) => entry.id === change.questionId)) {
        return fail("not_found", `${change.questionId} is not an open question.`);
      }
      return ok({
        ...content,
        openQuestions: content.openQuestions.filter((entry) => entry.id !== change.questionId),
      });
  }
}

/** The text a proposal would add, used to remember what the user dismissed. */
export function proposalSubject(change: PlanProposalChange): string {
  switch (change.type) {
    case "setGoal":
      return change.goal;
    case "addNonGoal":
    case "addConstraint":
    case "addQuestion":
      return change.text;
    case "addDecision":
      return change.decision.text;
    case "addRejected":
      return change.text;
    case "addStep":
      return change.step.title;
    case "resolveQuestion":
      return change.questionId;
  }
}

function hasDependencyCycle(steps: ReadonlyArray<PlanStep>): boolean {
  const byId = new Map(steps.map((step) => [step.id, step] as const));
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): boolean => {
    const current = state.get(id);
    if (current === "done") return false;
    if (current === "visiting") return true;
    state.set(id, "visiting");
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      if (byId.has(dependency) && visit(dependency)) return true;
    }
    state.set(id, "done");
    return false;
  };
  return steps.some((step) => visit(step.id));
}

/** Structural problems with a plan's ids and references, whatever its status. */
export function structuralProblems(content: PlanContent): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const duplicates = (label: string, ids: ReadonlyArray<string>) => {
    if (new Set(ids).size !== ids.length) problems.push(`Two ${label} share an id.`);
  };
  duplicates(
    "decisions",
    content.decisions.map((entry) => entry.id),
  );
  duplicates(
    "rejected alternatives",
    content.rejected.map((entry) => entry.id),
  );
  duplicates(
    "steps",
    content.steps.map((entry) => entry.id),
  );
  duplicates(
    "questions",
    content.openQuestions.map((entry) => entry.id),
  );
  const decisionIds = new Set(content.decisions.map((entry) => entry.id));
  const stepIds = new Set(content.steps.map((entry) => entry.id));
  for (const step of content.steps) {
    for (const ref of step.decisionRefs) {
      if (!decisionIds.has(ref))
        problems.push(`${step.id} refers to ${ref}, which is not a decision.`);
    }
    for (const dependency of step.dependsOn) {
      if (!stepIds.has(dependency)) {
        problems.push(`${step.id} depends on ${dependency}, which is not a step.`);
      }
      if (dependency === step.id) problems.push(`${step.id} depends on itself.`);
    }
  }
  if (hasDependencyCycle(content.steps)) problems.push("The steps depend on each other in a loop.");
  return problems;
}

/**
 * What stops a draft from being approved. Approval freezes the plan, so
 * ambiguity is settled here instead of in the middle of a run.
 */
export function approvalProblems(content: PlanContent): ReadonlyArray<string> {
  const problems: Array<string> = [];
  if (content.goal === null) problems.push("The plan has no goal.");
  if (content.steps.length === 0) problems.push("The plan has no steps.");
  if (content.openQuestions.length > 0) {
    problems.push(
      `Open questions remain: ${content.openQuestions.map((entry) => entry.id).join(", ")}. Answer them or remove them.`,
    );
  }
  for (const step of content.steps) {
    if (step.checks.length === 0) problems.push(`${step.id} has no acceptance checks.`);
  }
  problems.push(...structuralProblems(content));
  return problems;
}

export function versionHash(content: PlanContent): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 12);
}

/** Progress for a step that was never touched. */
export const pendingStepState = (stepId: string): PlanStepState => ({
  stepId,
  status: "pending",
  evidence: null,
  startedAt: null,
  completedAt: null,
});

/**
 * Step progress for a new version of the plan. A step that is unchanged keeps
 * its progress, so revising the plan never makes finished work run again; a
 * step whose text changed starts over.
 */
export function reconcileStepStates(
  previous: PlanContent,
  next: PlanContent,
  states: ReadonlyArray<PlanStepState>,
): ReadonlyArray<PlanStepState> {
  const previousSteps = new Map(
    previous.steps.map((step) => [step.id, JSON.stringify(step)] as const),
  );
  const previousStates = new Map(states.map((state) => [state.stepId, state] as const));
  return next.steps.map((step) => {
    const carried = previousStates.get(step.id);
    return carried !== undefined && previousSteps.get(step.id) === JSON.stringify(step)
      ? carried
      : pendingStepState(step.id);
  });
}

const FINISHED = new Set(["done", "skipped"]);

export function stepStateOf(
  states: ReadonlyArray<PlanStepState>,
  stepId: string,
): PlanStepState | undefined {
  return states.find((state) => state.stepId === stepId);
}

/** The step the agent should be on: one already running, else the first whose dependencies finished. */
export function currentStep(
  content: PlanContent,
  states: ReadonlyArray<PlanStepState>,
): PlanStep | null {
  const running = content.steps.find((step) => stepStateOf(states, step.id)?.status === "running");
  if (running !== undefined) return running;
  return (
    content.steps.find(
      (step) =>
        (stepStateOf(states, step.id)?.status ?? "pending") === "pending" &&
        step.dependsOn.every((id) => FINISHED.has(stepStateOf(states, id)?.status ?? "pending")),
    ) ?? null
  );
}

export function allStepsFinished(
  content: PlanContent,
  states: ReadonlyArray<PlanStepState>,
): boolean {
  return (
    content.steps.length > 0 &&
    content.steps.every((step) => FINISHED.has(stepStateOf(states, step.id)?.status ?? "pending"))
  );
}

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;

/**
 * The always-present part of an approved plan. It carries nothing that changes
 * while steps run, so its text is identical on every turn of a version and a
 * provider's prompt cache keeps hitting it.
 */
export function renderStableBlock(input: {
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

/** The part that changes as steps finish: where the agent is, and what this step requires. */
export function renderStepBlock(input: {
  readonly content: PlanContent;
  readonly states: ReadonlyArray<PlanStepState>;
}): string {
  const { content, states } = input;
  const step = currentStep(content, states);
  const finished = content.steps.filter((entry) =>
    FINISHED.has(stepStateOf(states, entry.id)?.status ?? "pending"),
  ).length;
  if (step === null) {
    return allStepsFinished(content, states)
      ? `<plan-progress>${finished} of ${content.steps.length} steps finished. Report the result to the user.</plan-progress>`
      : `<plan-progress>${finished} of ${content.steps.length} steps finished. No step can start yet; check dependencies with dak_plan_get.</plan-progress>`;
  }
  const soft = content.decisions.filter(
    (decision) => decision.strength === "soft" && step.decisionRefs.includes(decision.id),
  );
  const lines = [
    `<current-step id="${step.id}" progress="${finished}/${content.steps.length}">`,
    step.title,
    step.description,
    step.scope.length > 0
      ? `Change only files matching: ${step.scope.join(", ")}`
      : "No file scope is set for this step.",
    "Checks:",
    ...step.checks.map((check, index) => `${index + 1}. [${check.type}] ${check.spec}`),
    ...(soft.length > 0
      ? ["Preferences:", ...soft.map((decision) => `- ${decision.id}: ${decision.text}`)]
      : []),
    `Call dak_plan_step_start before changing files, and dak_plan_step_done with evidence for every check when finished.`,
    "</current-step>",
  ];
  const text = lines.join("\n");
  const cap = PLAN_STEP_BLOCK_TOKEN_BUDGET * 4;
  return text.length <= cap
    ? text
    : `${clip(text, cap - 80)}\n(Cut for length: call dak_plan_get for the full step.)\n</current-step>`;
}

/** Tokens the stable block takes; approval refuses a plan over the budget. */
export function stableBlockTokens(content: PlanContent): number {
  return estimateTokens(renderStableBlock({ version: 1, hash: "000000000000", content }));
}

export function budgetProblem(content: PlanContent): string | null {
  const tokens = stableBlockTokens(content);
  return tokens <= PLAN_STABLE_BLOCK_TOKEN_BUDGET
    ? null
    : `The plan takes about ${tokens} tokens of the agent's context on every turn, over the ${PLAN_STABLE_BLOCK_TOKEN_BUDGET} allowed. Split it into phases, or shorten the decisions.`;
}

/** What the agent is told while a plan is still being built. */
export function renderPlanningContext(input: {
  readonly rev: number;
  readonly content: PlanContent;
  readonly dismissed: ReadonlyArray<string>;
}): string {
  const { content } = input;
  const line = (text: string) => clip(text, 200);
  const lines: Array<string> = [
    `<thread-plan status="drafting" rev="${input.rev}">`,
    "This thread is building a plan with the user. Nothing is saved until the user accepts it.",
    "When the conversation reaches a conclusion, call dak_plan_propose once for it: a goal, constraint, decision, rejected alternative, step, or open question. Propose conclusions the user agreed to or clearly leaned toward, never ideas still being explored.",
    "Before proposing a decision, check it against the goal, the constraints, the project's conventions and sound engineering principles such as single responsibility, idempotency, least privilege, reversibility and testability. Name the principles it serves and the alternatives it beat. When the user rules an approach out, propose it as rejected with the reason.",
    "Do not change files while planning unless the user asks.",
    "Draft so far:",
    `Goal: ${content.goal === null ? "not set" : line(content.goal)}`,
  ];
  if (content.constraints.length > 0) {
    lines.push("Constraints:", ...content.constraints.map((text) => `- ${line(text)}`));
  }
  if (content.decisions.length > 0) {
    lines.push(
      "Decisions:",
      ...content.decisions.map((entry) => `- ${entry.id} [${entry.strength}]: ${line(entry.text)}`),
    );
  }
  if (content.rejected.length > 0) {
    lines.push(
      "Rejected:",
      ...content.rejected.map((entry) => `- ${entry.id}: ${line(entry.text)}`),
    );
  }
  if (content.steps.length > 0) {
    lines.push("Steps:", ...content.steps.map((entry) => `- ${entry.id}: ${line(entry.title)}`));
  }
  if (content.openQuestions.length > 0) {
    lines.push(
      "Open questions:",
      ...content.openQuestions.map((entry) => `- ${entry.id}: ${line(entry.text)}`),
    );
  }
  if (input.dismissed.length > 0) {
    lines.push(
      "The user dismissed these proposals; do not propose them again:",
      ...input.dismissed.slice(-20).map((text) => `- ${clip(text, 120)}`),
    );
  }
  lines.push("</thread-plan>");
  return lines.join("\n");
}
