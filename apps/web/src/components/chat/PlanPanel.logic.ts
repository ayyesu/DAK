import type {
  Plan,
  PlanContent,
  PlanProposalChange,
  PlanSnapshot,
  PlanStepStatus,
} from "@dak/contracts";

/**
 * What the plan panel decides without rendering: how a plan is summarized,
 * how a proposal reads, and what stands between a draft and its approval. The
 * server stays the authority on approval; these hints only tell the user why
 * the button is off before they press it.
 */

export type PlanPhase = "none" | Plan["status"];

export function planPhase(snapshot: PlanSnapshot | null | undefined): PlanPhase {
  return snapshot?.plan?.status ?? "none";
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The one-line summary in the panel header, such as "Plan v3 · 6 decisions · 2 to review". */
export function planChipLabel(snapshot: PlanSnapshot): string {
  const plan = snapshot.plan;
  if (plan === null) return "";
  const parts = [plan.version === 0 ? "Plan draft" : `Plan v${plan.version}`];
  const { finished, total } = stepProgress(plan);
  if (plan.status === "drafting") {
    parts.push(plural(plan.content.decisions.length, "decision"));
  } else if (total > 0) {
    parts.push(`${finished}/${total} steps`);
  }
  if (snapshot.proposals.length > 0) parts.push(`${snapshot.proposals.length} to review`);
  if (snapshot.deviations.length > 0) {
    parts.push(plural(snapshot.deviations.length, "deviation request"));
  }
  return parts.join(" · ");
}

export function stepStatusOf(plan: Plan, stepId: string): PlanStepStatus {
  return plan.stepStates.find((state) => state.stepId === stepId)?.status ?? "pending";
}

export function stepProgress(plan: Plan): { readonly finished: number; readonly total: number } {
  const finished = plan.content.steps.filter((step) => {
    const status = stepStatusOf(plan, step.id);
    return status === "done" || status === "skipped";
  }).length;
  return { finished, total: plan.content.steps.length };
}

/** Something is waiting on the user: a proposal to accept or a deviation to answer. */
export function planNeedsAttention(snapshot: PlanSnapshot | null | undefined): boolean {
  return (
    snapshot !== null &&
    snapshot !== undefined &&
    (snapshot.proposals.length > 0 || snapshot.deviations.length > 0)
  );
}

export interface PlanChangeDescription {
  readonly kind: string;
  readonly title: string;
  readonly details: ReadonlyArray<string>;
}

/** How a proposed change reads on its card. */
export function describePlanChange(change: PlanProposalChange): PlanChangeDescription {
  switch (change.type) {
    case "setGoal":
      return { kind: "Goal", title: change.goal, details: [] };
    case "addNonGoal":
      return { kind: "Non-goal", title: change.text, details: [] };
    case "addConstraint":
      return { kind: "Constraint", title: change.text, details: [] };
    case "addDecision": {
      const { decision } = change;
      return {
        kind: decision.strength === "hard" ? "Decision" : "Preference",
        title: decision.text,
        details: [
          `Why: ${decision.rationale}`,
          `Principles: ${decision.principles.join(", ")}`,
          ...(decision.alternativesConsidered.length > 0
            ? [`Instead of: ${decision.alternativesConsidered.join("; ")}`]
            : []),
        ],
      };
    }
    case "addRejected":
      return { kind: "Rejected", title: change.text, details: [`Why not: ${change.reason}`] };
    case "addStep":
      return {
        kind: "Step",
        title: change.step.title,
        details: [
          change.step.description,
          ...change.step.checks.map((check) => `Check (${check.type}): ${check.spec}`),
          ...(change.step.scope.length > 0 ? [`Scope: ${change.step.scope.join(", ")}`] : []),
        ],
      };
    case "addQuestion":
      return { kind: "Open question", title: change.text, details: [] };
    case "resolveQuestion":
      return { kind: "Answered question", title: change.questionId, details: [] };
    case "editDecision":
      return {
        kind: "Edit decision",
        title: change.text ?? change.decisionId,
        details: [
          ...(change.rationale === undefined ? [] : [`Why: ${change.rationale}`]),
          ...(change.strength === undefined ? [] : [`Strength: ${change.strength}`]),
        ],
      };
    case "removeDecision":
      return { kind: "Remove decision", title: change.decisionId, details: [] };
    case "removeRejected":
      return { kind: "Remove rejected", title: change.rejectedId, details: [] };
    case "editRejected":
      return {
        kind: "Edit rejected",
        title: change.text ?? change.rejectedId,
        details: change.reason === undefined ? [] : [`Why not: ${change.reason}`],
      };
    case "editStep":
      return {
        kind: "Edit step",
        title: change.title ?? change.stepId,
        details: [
          ...(change.description === undefined ? [] : [change.description]),
          ...(change.checks === undefined
            ? []
            : change.checks.map((check) => `Check (${check.type}): ${check.spec}`)),
          ...(change.scope === undefined || change.scope.length === 0
            ? []
            : [`Scope: ${change.scope.join(", ")}`]),
        ],
      };
    case "removeStep":
      return { kind: "Remove step", title: change.stepId, details: [] };
    case "removeListItem":
      return {
        kind: change.section === "constraints" ? "Remove constraint" : "Remove non-goal",
        title: change.text,
        details: [],
      };
  }
}

/** Why a draft cannot be approved yet, in the order the user would fix them. */
export function approvalBlockers(
  content: PlanContent,
  pendingProposals: number,
): ReadonlyArray<string> {
  const blockers: Array<string> = [];
  if (content.goal === null) blockers.push("Set a goal.");
  if (content.steps.length === 0) blockers.push("Add at least one step.");
  if (content.openQuestions.length > 0) {
    blockers.push(`Answer ${plural(content.openQuestions.length, "open question")}.`);
  }
  for (const step of content.steps) {
    if (step.checks.length === 0) blockers.push(`${step.id} needs an acceptance check.`);
  }
  if (pendingProposals > 0) {
    blockers.push(`Review ${plural(pendingProposals, "proposal")} first.`);
  }
  return blockers;
}

export const STEP_STATUS_LABEL: Record<PlanStepStatus, string> = {
  pending: "Pending",
  running: "Running",
  done: "Done",
  skipped: "Skipped",
};

export const PLAN_STATUS_LABEL: Record<Plan["status"], string> = {
  drafting: "Drafting",
  approved: "Approved",
  executing: "In progress",
  completed: "Completed",
};

/**
 * Edits to a draft, as pure functions over its content. Each returns the new
 * content, or the same object when the edit would change nothing, so the panel
 * only calls the server for a real change. The server checks the result again.
 */
export type PlanTextSection = "constraints" | "nonGoals";

const trimmed = (text: string) => text.trim();

export function withGoal(content: PlanContent, goal: string): PlanContent {
  const next = trimmed(goal);
  const value = next === "" ? null : next;
  return value === content.goal ? content : { ...content, goal: value };
}

export function withTextAt(
  content: PlanContent,
  section: PlanTextSection,
  index: number,
  text: string,
): PlanContent {
  const next = trimmed(text);
  const current = content[section][index];
  if (next === "" || current === undefined || current === next) return content;
  return {
    ...content,
    [section]: content[section].map((item, at) => (at === index ? next : item)),
  };
}

export function withoutTextAt(
  content: PlanContent,
  section: PlanTextSection,
  index: number,
): PlanContent {
  return content[section][index] === undefined
    ? content
    : { ...content, [section]: content[section].filter((_, at) => at !== index) };
}

export function withDecision(
  content: PlanContent,
  id: string,
  patch: {
    readonly text?: string;
    readonly rationale?: string;
    readonly strength?: "hard" | "soft";
  },
): PlanContent {
  const text = patch.text === undefined ? undefined : trimmed(patch.text);
  const rationale = patch.rationale === undefined ? undefined : trimmed(patch.rationale);
  if (text === "" || rationale === "") return content;
  let changed = false;
  const decisions = content.decisions.map((decision) => {
    if (decision.id !== id) return decision;
    const next = {
      ...decision,
      text: text ?? decision.text,
      rationale: rationale ?? decision.rationale,
      strength: patch.strength ?? decision.strength,
    };
    changed =
      next.text !== decision.text ||
      next.rationale !== decision.rationale ||
      next.strength !== decision.strength;
    return next;
  });
  return changed ? { ...content, decisions } : content;
}

/** A removed decision also leaves the steps that referred to it, so the plan stays valid. */
export function withoutDecision(content: PlanContent, id: string): PlanContent {
  if (!content.decisions.some((decision) => decision.id === id)) return content;
  return {
    ...content,
    decisions: content.decisions.filter((decision) => decision.id !== id),
    steps: content.steps.map((step) => ({
      ...step,
      decisionRefs: step.decisionRefs.filter((ref) => ref !== id),
    })),
  };
}

export function withoutRejected(content: PlanContent, id: string): PlanContent {
  return content.rejected.some((entry) => entry.id === id)
    ? { ...content, rejected: content.rejected.filter((entry) => entry.id !== id) }
    : content;
}

/** Removing a question is answering it: the answer belongs in the decisions the user adds. */
export function withoutQuestion(content: PlanContent, id: string): PlanContent {
  return content.openQuestions.some((entry) => entry.id === id)
    ? { ...content, openQuestions: content.openQuestions.filter((entry) => entry.id !== id) }
    : content;
}

const mapStep = (
  content: PlanContent,
  id: string,
  update: (step: PlanContent["steps"][number]) => PlanContent["steps"][number],
): PlanContent => {
  let changed = false;
  const steps = content.steps.map((step) => {
    if (step.id !== id) return step;
    const next = update(step);
    if (next !== step) changed = true;
    return next;
  });
  return changed ? { ...content, steps } : content;
};

export function withStep(
  content: PlanContent,
  id: string,
  patch: {
    readonly title?: string;
    readonly description?: string;
    readonly scope?: ReadonlyArray<string>;
    readonly decisionRefs?: ReadonlyArray<string>;
    readonly phase?: number;
  },
): PlanContent {
  const title = patch.title === undefined ? undefined : trimmed(patch.title);
  const description = patch.description === undefined ? undefined : trimmed(patch.description);
  if (title === "" || description === "") return content;
  return mapStep(content, id, (step) => {
    const next = {
      ...step,
      title: title ?? step.title,
      description: description ?? step.description,
      scope: patch.scope === undefined ? step.scope : [...patch.scope],
      decisionRefs: patch.decisionRefs === undefined ? step.decisionRefs : [...patch.decisionRefs],
      phase: patch.phase === undefined ? step.phase : patch.phase,
    };
    return next.title === step.title &&
      next.description === step.description &&
      next.scope.join("\0") === step.scope.join("\0") &&
      next.decisionRefs.join("\0") === step.decisionRefs.join("\0") &&
      (next.phase ?? 1) === (step.phase ?? 1)
      ? step
      : next;
  });
}

export function withStepCheck(
  content: PlanContent,
  stepId: string,
  index: number,
  spec: string,
): PlanContent {
  const next = trimmed(spec);
  if (next === "") return content;
  return mapStep(content, stepId, (step) => {
    const check = step.checks[index];
    if (check === undefined || check.spec === next) return step;
    return {
      ...step,
      checks: step.checks.map((entry, at) => (at === index ? { ...entry, spec: next } : entry)),
    };
  });
}

export function withoutStepCheck(content: PlanContent, stepId: string, index: number): PlanContent {
  return mapStep(content, stepId, (step) =>
    step.checks.length <= 1 || step.checks[index] === undefined
      ? step
      : { ...step, checks: step.checks.filter((_, at) => at !== index) },
  );
}

export function withAddedStepCheck(content: PlanContent, stepId: string): PlanContent {
  return mapStep(content, stepId, (step) =>
    step.checks.length >= 12
      ? step
      : {
          ...step,
          checks: [...step.checks, { type: "manual" as const, spec: "Describe the check" }],
        },
  );
}

/** The highest phase any step belongs to (1 when the plan has no phases). */
export function planMaxPhase(content: PlanContent): number {
  return content.steps.reduce((max, step) => Math.max(max, step.phase ?? 1), 1);
}

/** Phases unlocked for execution; plans approved before phases read as fully approved. */
export function approvedPhaseOf(plan: Pick<Plan, "approvedPhase" | "content">): number {
  return plan.approvedPhase ?? planMaxPhase(plan.content);
}

const WARNING_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "is",
  "are",
  "be",
  "with",
  "by",
  "at",
  "from",
  "that",
  "this",
  "it",
  "its",
  "as",
  "into",
  "must",
  "should",
  "when",
  "then",
  "than",
  "all",
  "any",
]);
const NEGATION_WORDS = new Set(["never", "not", "no", "avoid", "without", "cannot"]);

/**
 * Advisory (non-blocking) plan smells the server does not police: hard
 * decisions that read as near-duplicates or contradictions of each other, and
 * hard decisions no step references (they only ride in the index, where an
 * agent that never fetches them will never see their text).
 */
export function planWarnings(content: PlanContent): ReadonlyArray<string> {
  const warnings: Array<string> = [];
  const tokenize = (text: string) =>
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2 && !WARNING_STOPWORDS.has(word));
  const negated = (text: string) =>
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .some((word) => NEGATION_WORDS.has(word));
  const hard = content.decisions.filter((decision) => decision.strength === "hard");
  for (let left = 0; left < hard.length; left += 1) {
    for (let right = left + 1; right < hard.length; right += 1) {
      const a = hard[left]!;
      const b = hard[right]!;
      const aTokens = new Set(tokenize(a.text));
      const bTokens = new Set(tokenize(b.text));
      const union = new Set([...aTokens, ...bTokens]);
      if (union.size === 0) continue;
      const overlap = [...aTokens].filter((token) => bTokens.has(token)).length / union.size;
      const opposite = negated(a.text) !== negated(b.text);
      if (overlap >= 0.45 && opposite) {
        warnings.push(`${a.id} and ${b.id} look contradictory — check them before approving.`);
      } else if (overlap >= 0.8) {
        warnings.push(`${a.id} and ${b.id} look like near-duplicates.`);
      }
    }
  }
  const referenced = new Set(content.steps.flatMap((step) => step.decisionRefs));
  for (const decision of hard) {
    if (!referenced.has(decision.id)) {
      warnings.push(
        `${decision.id} is a hard decision no step references — attach it to a step where it applies.`,
      );
    }
  }
  return warnings.slice(0, 5);
}

/** The whole plan as Markdown, for sharing outside DAK. */
export function planToMarkdown(plan: Plan): string {
  const { content } = plan;
  const lines: Array<string> = [
    `# ${content.goal ?? "Untitled plan"}`,
    "",
    `Status: ${plan.status} · Version ${plan.version}`,
  ];
  if (content.constraints.length > 0) {
    lines.push("", "## Constraints", ...content.constraints.map((text) => `- ${text}`));
  }
  if (content.nonGoals.length > 0) {
    lines.push("", "## Not doing", ...content.nonGoals.map((text) => `- ${text}`));
  }
  if (content.decisions.length > 0) {
    lines.push("", "## Decisions");
    for (const decision of content.decisions) {
      lines.push(
        `- **${decision.id} (${decision.strength})**: ${decision.text} — Why: ${decision.rationale} Principles: ${decision.principles.join(", ")}.${decision.alternativesConsidered.length > 0 ? ` Instead of: ${decision.alternativesConsidered.join("; ")}.` : ""}`,
      );
    }
  }
  if (content.rejected.length > 0) {
    lines.push(
      "",
      "## Rejected",
      ...content.rejected.map((entry) => `- **${entry.id}**: ${entry.text} — ${entry.reason}`),
    );
  }
  if (content.steps.length > 0) {
    lines.push("", "## Steps");
    for (const step of content.steps) {
      const state = plan.stepStates.find((entry) => entry.stepId === step.id);
      lines.push(
        "",
        `### ${step.id}: ${step.title}${(step.phase ?? 1) > 1 ? ` (phase ${step.phase})` : ""} — ${state?.status ?? "pending"}`,
        step.description,
      );
      if (step.scope.length > 0) lines.push(`Scope: ${step.scope.join(", ")}`);
      if (step.decisionRefs.length > 0) lines.push(`Uses: ${step.decisionRefs.join(", ")}`);
      lines.push("Checks:", ...step.checks.map((check) => `- [${check.type}] ${check.spec}`));
      const results = state?.checkResults ?? [];
      if (results.length > 0) {
        lines.push(
          "Verified:",
          ...results.map((result) => `- [${result.status}] ${result.spec} — ${result.detail}`),
        );
      }
      if (state?.evidence) lines.push(`Evidence: ${state.evidence}`);
    }
  }
  return lines.join("\n");
}

/** A removed step also leaves the steps that waited for it. */
export function withoutStep(content: PlanContent, id: string): PlanContent {
  if (!content.steps.some((step) => step.id === id)) return content;
  return {
    ...content,
    steps: content.steps
      .filter((step) => step.id !== id)
      .map((step) => ({ ...step, dependsOn: step.dependsOn.filter((ref) => ref !== id) })),
  };
}
