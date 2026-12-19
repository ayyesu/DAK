// @effect-diagnostics nodeBuiltinImport:off - Effect has no incremental digest.
import * as NodeCrypto from "node:crypto";

import {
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
    case "editDecision": {
      const decision = content.decisions.find((entry) => entry.id === change.decisionId);
      if (decision === undefined) {
        return fail("not_found", `${change.decisionId} is not a decision.`);
      }
      const nextDecision = {
        ...decision,
        ...(change.text === undefined ? {} : { text: change.text }),
        ...(change.rationale === undefined ? {} : { rationale: change.rationale }),
        ...(change.strength === undefined ? {} : { strength: change.strength }),
      };
      if (JSON.stringify(nextDecision) === JSON.stringify(decision)) {
        return fail("invalid", `That edit changes nothing about ${decision.id}.`);
      }
      return ok({
        ...content,
        decisions: content.decisions.map((entry) =>
          entry.id === decision.id ? nextDecision : entry,
        ),
      });
    }
    case "removeDecision": {
      if (!content.decisions.some((entry) => entry.id === change.decisionId)) {
        return fail("not_found", `${change.decisionId} is not a decision.`);
      }
      return ok({
        ...content,
        decisions: content.decisions.filter((entry) => entry.id !== change.decisionId),
        steps: content.steps.map((step) => ({
          ...step,
          decisionRefs: step.decisionRefs.filter((ref) => ref !== change.decisionId),
        })),
      });
    }
    case "removeRejected": {
      if (!content.rejected.some((entry) => entry.id === change.rejectedId)) {
        return fail("not_found", `${change.rejectedId} is not a rejected alternative.`);
      }
      return ok({
        ...content,
        rejected: content.rejected.filter((entry) => entry.id !== change.rejectedId),
      });
    }
    case "editRejected": {
      const entry = content.rejected.find((candidate) => candidate.id === change.rejectedId);
      if (entry === undefined) {
        return fail("not_found", `${change.rejectedId} is not a rejected alternative.`);
      }
      const next = {
        ...entry,
        ...(change.text === undefined ? {} : { text: change.text }),
        ...(change.reason === undefined ? {} : { reason: change.reason }),
      };
      if (JSON.stringify(next) === JSON.stringify(entry)) {
        return fail("invalid", `That edit changes nothing about ${entry.id}.`);
      }
      return ok({
        ...content,
        rejected: content.rejected.map((candidate) =>
          candidate.id === entry.id ? next : candidate,
        ),
      });
    }
    case "editStep": {
      const step = content.steps.find((entry) => entry.id === change.stepId);
      if (step === undefined) {
        return fail("not_found", `${change.stepId} is not a step.`);
      }
      const nextStep = {
        ...step,
        ...(change.title === undefined ? {} : { title: change.title }),
        ...(change.description === undefined ? {} : { description: change.description }),
        ...(change.checks === undefined ? {} : { checks: change.checks }),
        ...(change.scope === undefined ? {} : { scope: change.scope }),
        ...(change.decisionRefs === undefined ? {} : { decisionRefs: change.decisionRefs }),
        ...(change.dependsOn === undefined ? {} : { dependsOn: change.dependsOn }),
        ...(change.phase === undefined ? {} : { phase: change.phase }),
      };
      if (JSON.stringify(nextStep) === JSON.stringify(step)) {
        return fail("invalid", `That edit changes nothing about ${step.id}.`);
      }
      const candidate = {
        ...content,
        steps: content.steps.map((entry) => (entry.id === step.id ? nextStep : entry)),
      };
      const problems = structuralProblems(candidate);
      return problems.length > 0 ? fail("invalid", problems.join(" ")) : ok(candidate);
    }
    case "removeStep": {
      if (!content.steps.some((entry) => entry.id === change.stepId)) {
        return fail("not_found", `${change.stepId} is not a step.`);
      }
      return ok({
        ...content,
        steps: content.steps
          .filter((entry) => entry.id !== change.stepId)
          .map((entry) => ({
            ...entry,
            dependsOn: entry.dependsOn.filter((ref) => ref !== change.stepId),
          })),
      });
    }
    case "removeListItem": {
      const wanted = normalizePlanText(change.text);
      const index = content[change.section].findIndex(
        (entry) => normalizePlanText(entry) === wanted,
      );
      if (index < 0) {
        return fail(
          "not_found",
          `That ${change.section === "constraints" ? "constraint" : "non-goal"} is not in the plan.`,
        );
      }
      return ok({
        ...content,
        [change.section]: content[change.section].filter((_, at) => at !== index),
      });
    }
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
    case "editDecision":
    case "removeDecision":
      return change.decisionId;
    case "removeRejected":
    case "editRejected":
      return change.rejectedId;
    case "editStep":
    case "removeStep":
      return change.stepId;
    case "removeListItem":
      return change.text;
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
  return NodeCrypto.createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 12);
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
 * Step progress for a new version of the plan. Progress survives wording
 * changes (title, description, phase); only changes to what execution must
 * satisfy — checks, scope, decision refs, dependencies — send a step back to
 * pending, so revising the plan never makes finished work run again over a typo.
 */
export function reconcileStepStates(
  previous: PlanContent,
  next: PlanContent,
  states: ReadonlyArray<PlanStepState>,
): ReadonlyArray<PlanStepState> {
  const executionShape = (step: PlanContent["steps"][number]) =>
    JSON.stringify({
      checks: step.checks,
      scope: step.scope,
      decisionRefs: step.decisionRefs,
      dependsOn: step.dependsOn,
    });
  const previousSteps = new Map(
    previous.steps.map((step) => [step.id, executionShape(step)] as const),
  );
  const previousStates = new Map(states.map((state) => [state.stepId, state] as const));
  return next.steps.map((step) => {
    const carried = previousStates.get(step.id);
    return carried !== undefined && previousSteps.get(step.id) === executionShape(step)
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

/**
 * The step the agent should be on: one already running, else the first whose
 * dependencies finished and whose phase is approved. Locked-phase steps are
 * never presented as current, so the agent is never aimed at locked work.
 */
export function currentStep(
  content: PlanContent,
  states: ReadonlyArray<PlanStepState>,
  approvedPhase?: number,
): PlanStep | null {
  const running = content.steps.find((step) => stepStateOf(states, step.id)?.status === "running");
  if (running !== undefined) return running;
  const phaseLimit = approvedPhase ?? planMaxPhase(content);
  return (
    content.steps.find(
      (step) =>
        (step.phase ?? 1) <= phaseLimit &&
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

/** Whether a workspace-relative path matches one scope glob (`**`, `*`, `?`). */
export function globMatches(pattern: string, path: string): boolean {
  const normalizedPattern = pattern.replaceAll("\\", "/").replace(/^\.\//, "");
  const normalizedPath = path.replaceAll("\\", "/").replace(/^\.\//, "");
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let source = "^";
  for (let index = 0; index < normalizedPattern.length; index += 1) {
    const char = normalizedPattern[index]!;
    if (char === "*") {
      if (normalizedPattern[index + 1] === "*") {
        if (normalizedPattern[index + 2] === "/") {
          source += "(?:.*/)?";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += escape(char);
    }
  }
  return new RegExp(`${source}$`).test(normalizedPath);
}

/** Changed files outside every scope glob; empty scope means unscoped (no violations). */
export function scopeViolations(
  scope: ReadonlyArray<string>,
  changedFiles: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (scope.length === 0) return [];
  return changedFiles.filter((file) => !scope.some((pattern) => globMatches(pattern, file)));
}

/** The highest phase any step belongs to (1 when the plan has no phases). */
export function planMaxPhase(content: PlanContent): number {
  return content.steps.reduce((max, step) => Math.max(max, step.phase ?? 1), 1);
}

/** Phases unlocked for execution; plans approved before phases read as fully approved. */
export function approvedPhaseOf(plan: {
  readonly approvedPhase?: number | undefined;
  readonly content: PlanContent;
}): number {
  return plan.approvedPhase ?? planMaxPhase(plan.content);
}

/**
 * The index of an approved plan: its name, decision ids, and step titles, and
 * nothing else. The full text is retrieved with `dak_plan_get` when the agent
 * needs it, so a long plan costs the same index on every turn however much
 * detail it carries. It changes only when the plan version does, so provider
 * prompt caches keep hitting it between versions.
 */
export function renderPlanIndex(input: {
  readonly version: number;
  readonly hash: string;
  readonly content: PlanContent;
}): string {
  const { content } = input;
  const lines: Array<string> = [
    `<thread-plan version="${input.version}" hash="${input.hash}">`,
    "This thread follows an approved plan, retrieved on demand rather than sent in full. The current step and its decisions are below. Before acting on any other decision or step, call dak_plan_get with its id. If a step cannot be done as written, or a decision turns out to be wrong, call dak_plan_request_deviation and stop work on that step. Do not work around the plan or bring back a rejected approach.",
  ];
  if (content.goal !== null) lines.push(`Goal: ${clip(content.goal, 400)}`);
  if (content.constraints.length > 0) {
    lines.push("Constraints:", ...content.constraints.map((text) => `- ${clip(text, 160)}`));
  }
  if (content.nonGoals.length > 0) {
    lines.push("Not doing:", ...content.nonGoals.map((text) => `- ${clip(text, 160)}`));
  }
  const hard = content.decisions.filter((decision) => decision.strength === "hard");
  const soft = content.decisions.filter((decision) => decision.strength === "soft");
  if (hard.length > 0) {
    lines.push("Hard decisions, follow exactly:");
    // Gists ride in the index so global rules are never invisible; the section
    // has its own ceiling, past which ids substitute for text until retrieval.
    let spent = 0;
    const omitted: Array<string> = [];
    for (const decision of hard) {
      const text = `- ${decision.id}: ${clip(decision.text, 160)} (why: ${clip(decision.rationale, 120)})`;
      if (spent + text.length > 2400) {
        omitted.push(decision.id);
      } else {
        lines.push(text);
        spent += text.length + 1;
      }
    }
    if (omitted.length > 0) {
      lines.push(
        `…and ${omitted.length} more hard decisions (${omitted.join(", ")}): call dak_plan_get for their full text.`,
      );
    }
  }
  if (soft.length > 0) {
    lines.push(`Preferences: ${soft.map((decision) => `${decision.id} (soft)`).join(", ")}`);
  }
  if (content.rejected.length > 0) {
    lines.push(
      "Rejected, do not use:",
      ...content.rejected.map((entry) => `- ${entry.id}: ${clip(entry.text, 90)}`),
    );
  }
  lines.push(
    "Steps, in order:",
    ...content.steps.map((step) => `- ${step.id}: ${clip(step.title, 90)}`),
    "Call dak_plan_get with a decision or step id for its full detail, and includeRejected for the rejected list.",
    "</thread-plan>",
  );
  return lines.join("\n");
}

/** One line kept on completed-plan follow-up turns so the decisions are not forgotten outright. */
export function renderCompletedReminder(input: {
  readonly version: number;
  readonly content: PlanContent;
}): string {
  const { content } = input;
  const lines: Array<string> = [
    `<thread-plan-complete version="${input.version}">This thread completed its plan${
      content.goal === null ? "" : `: ${clip(content.goal, 160)}`
    }. Its decisions still describe how this work was agreed; call dak_plan_get for detail if a follow-up touches them.</thread-plan-complete>`,
  ];
  if (content.decisions.length > 0) {
    lines.push(
      `Decisions: ${content.decisions.map((decision) => `${decision.id} (${decision.strength})`).join(", ")}`,
    );
  }
  return lines.join("\n");
}

/** The part that changes as steps finish: where the agent is, and what this step requires. */
export function renderStepBlock(input: {
  readonly content: PlanContent;
  readonly states: ReadonlyArray<PlanStepState>;
  readonly approvedPhase?: number | undefined;
}): string {
  const { content, states } = input;
  const step = currentStep(content, states, input.approvedPhase);
  const finished = content.steps.filter((entry) =>
    FINISHED.has(stepStateOf(states, entry.id)?.status ?? "pending"),
  ).length;
  if (step === null) {
    return allStepsFinished(content, states)
      ? `<plan-progress>${finished} of ${content.steps.length} steps finished. Report the result to the user.</plan-progress>`
      : `<plan-progress>${finished} of ${content.steps.length} steps finished. No approved step can start yet; check dependencies and phase approval with dak_plan_get or in the panel.</plan-progress>`;
  }
  const hard = content.decisions.filter(
    (decision) => decision.strength === "hard" && step.decisionRefs.includes(decision.id),
  );
  const soft = content.decisions.filter(
    (decision) => decision.strength === "soft" && step.decisionRefs.includes(decision.id),
  );
  // Clip per section first so a long description cannot push the checks and
  // decisions out entirely; the whole-block tail cut below is only a backstop.
  const assemble = (descriptionLimit: number, specLimit: number, rationaleLimit: number) =>
    [
      `<current-step id="${step.id}" progress="${finished}/${content.steps.length}">`,
      clip(step.title, 300),
      clip(step.description, descriptionLimit),
      step.scope.length > 0
        ? `Change only files matching: ${clip(step.scope.join(", "), 300)}`
        : "No file scope is set for this step.",
      ...(hard.length > 0
        ? [
            "Decisions to follow exactly:",
            ...hard.map(
              (decision) =>
                `- ${decision.id}: ${clip(decision.text, 400)} (why: ${clip(decision.rationale, rationaleLimit)})`,
            ),
          ]
        : []),
      "Checks:",
      ...step.checks.map(
        (check, index) => `${index + 1}. [${check.type}] ${clip(check.spec, specLimit)}`,
      ),
      ...(soft.length > 0
        ? [
            "Preferences:",
            ...soft.map((decision) => `- ${decision.id}: ${clip(decision.text, specLimit)}`),
          ]
        : []),
      `Call dak_plan_step_start before changing files, and dak_plan_step_done with evidence for every check when finished.`,
      "</current-step>",
    ].join("\n");
  const cap = PLAN_STEP_BLOCK_TOKEN_BUDGET * 4;
  const text = assemble(700, 300, 300);
  if (text.length <= cap) return text;
  const tightened = assemble(240, 120, 120);
  return tightened.length <= cap
    ? tightened
    : `${clip(tightened, cap - 80)}\n(Cut for length: call dak_plan_get for the full step.)\n</current-step>`;
}

/** What the agent is told while a plan is still being built. */
export function renderPlanningContext(input: {
  readonly rev: number;
  readonly content: PlanContent;
  readonly dismissed: ReadonlyArray<string>;
}): string {
  const { content } = input;
  const line = (text: string) => clip(text, 200);
  const header: Array<string> = [
    `<thread-plan status="drafting" rev="${input.rev}">`,
    "This thread is building a plan with the user. Nothing is saved until the user accepts it.",
    "When the conversation reaches a conclusion, call dak_plan_propose once for it: a goal, constraint, decision, rejected alternative, step, or open question. Propose conclusions the user agreed to or clearly leaned toward, never ideas still being explored.",
    "Before proposing a decision, check it against the goal, the constraints, the project's conventions and sound engineering principles such as single responsibility, idempotency, least privilege, reversibility and testability. Name the principles it serves and the alternatives it beat. When the user rules an approach out, propose it as rejected with the reason.",
    "When approved, the plan is not sent in full: each turn carries an index (goal, decision ids, step titles), the current step with its decisions, and dak_plan_get for anything else the agent selects. Retrieved text still enters the agent's context, so keep decisions concise anyway and put step detail in the steps.",
    "Do not change files while planning unless the user asks.",
    "Draft so far:",
  ];
  // Sections in output order, filled in priority order under one total budget
  // so a large draft cannot grow this block without bound every planning turn.
  const sections: Array<{
    readonly label: string | null;
    readonly lines: ReadonlyArray<string>;
    readonly priority: number;
  }> = [
    {
      label: null,
      lines: [`Goal: ${content.goal === null ? "not set" : line(content.goal)}`],
      priority: 0,
    },
    ...(content.constraints.length > 0
      ? [
          {
            label: "Constraints:",
            lines: content.constraints.map((text) => `- ${line(text)}`),
            priority: 1,
          },
        ]
      : []),
    ...(content.decisions.length > 0
      ? [
          {
            label: "Decisions:",
            lines: content.decisions.map(
              (entry) => `- ${entry.id} [${entry.strength}]: ${line(entry.text)}`,
            ),
            priority: 2,
          },
        ]
      : []),
    ...(content.rejected.length > 0
      ? [
          {
            label: "Rejected:",
            lines: content.rejected.map((entry) => `- ${entry.id}: ${line(entry.text)}`),
            priority: 5,
          },
        ]
      : []),
    ...(content.steps.length > 0
      ? [
          {
            label: "Steps:",
            lines: content.steps.map((entry) => `- ${entry.id}: ${line(entry.title)}`),
            priority: 3,
          },
        ]
      : []),
    ...(content.openQuestions.length > 0
      ? [
          {
            label: "Open questions:",
            lines: content.openQuestions.map((entry) => `- ${entry.id}: ${line(entry.text)}`),
            priority: 4,
          },
        ]
      : []),
    ...(input.dismissed.length > 0
      ? [
          {
            label: "The user dismissed these proposals; do not propose them again:",
            lines: input.dismissed.slice(-20).map((text) => `- ${clip(text, 120)}`),
            priority: 6,
          },
        ]
      : []),
  ];
  const MAX_TOTAL_CHARS = 6000;
  let budget = MAX_TOTAL_CHARS - header.join("\n").length - 200;
  const included = sections.map(() => [] as Array<string>);
  let omitted = 0;
  const byPriority = sections
    .map((section, index) => ({ section, index }))
    .toSorted((left, right) => left.section.priority - right.section.priority);
  for (const { section, index } of byPriority) {
    const target = included[index]!;
    if (section.label !== null) {
      if (budget < section.label.length + 1) {
        omitted += section.lines.length;
        continue;
      }
      budget -= section.label.length + 1;
    }
    for (const entryLine of section.lines) {
      if (budget < entryLine.length + 1) {
        omitted += 1;
        continue;
      }
      budget -= entryLine.length + 1;
      target.push(entryLine);
    }
  }
  const lines: Array<string> = [...header];
  sections.forEach((section, index) => {
    const sectionLines = included[index]!;
    if (sectionLines.length === 0) return;
    if (section.label !== null) lines.push(section.label);
    lines.push(...sectionLines);
  });
  if (omitted > 0) {
    lines.push(
      `(Draft summary cut for length: ${omitted} item(s) omitted — call dak_plan_get with ids for specific decisions or steps.)`,
    );
  }
  lines.push("</thread-plan>");
  return lines.join("\n");
}
