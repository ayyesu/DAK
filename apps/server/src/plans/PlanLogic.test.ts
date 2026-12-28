import { expect, it } from "@effect/vitest";
import type { PlanContent, PlanDecisionDraft, PlanStepDraft, PlanStepState } from "@dak/contracts";

import {
  allStepsFinished,
  applyPlanChange,
  approvalProblems,
  currentStep,
  emptyPlanContent,
  globMatches,
  nextPlanId,
  normalizePlanText,
  pendingStepState,
  reconcileStepStates,
  renderPlanIndex,
  renderPlanningContext,
  renderStepBlock,
  scopeViolations,
  structuralProblems,
  versionHash,
} from "./PlanLogic.ts";

const decisionDraft = (
  text: string,
  overrides: Partial<PlanDecisionDraft> = {},
): PlanDecisionDraft => ({
  text,
  rationale: "It keeps writes idempotent.",
  principles: ["idempotency"],
  strength: "hard",
  alternativesConsidered: ["Locks"],
  ...overrides,
});

const stepDraft = (title: string, overrides: Partial<PlanStepDraft> = {}): PlanStepDraft => ({
  title,
  description: `Do ${title}.`,
  decisionRefs: [],
  scope: [],
  checks: [{ type: "command", spec: "vp test run" }],
  dependsOn: [],
  ...overrides,
});

const apply = (content: PlanContent, change: Parameters<typeof applyPlanChange>[1]) => {
  const result = applyPlanChange(content, change);
  if (!result.ok) throw new Error(`${result.reason}: ${result.message}`);
  return result.value;
};

const approvable = (): PlanContent => {
  let content = apply(emptyPlanContent, { type: "setGoal", goal: "Add optimistic edits" });
  content = apply(content, {
    type: "addDecision",
    decision: decisionDraft("Use optimistic concurrency"),
  });
  content = apply(content, {
    type: "addStep",
    step: stepDraft("Add revision column", { decisionRefs: ["D-1"] }),
  });
  content = apply(content, {
    type: "addStep",
    step: stepDraft("Reject stale writes", { dependsOn: ["S-1"] }),
  });
  return content;
};

it("normalizes case, spacing and closing punctuation", () => {
  expect(normalizePlanText("  Use   OPTIMISTIC concurrency. ")).toBe("use optimistic concurrency");
});

it("numbers ids per prefix and never reuses a live one", () => {
  expect(nextPlanId("D", [])).toBe("D-1");
  expect(nextPlanId("D", ["D-1", "D-4", "S-9"])).toBe("D-5");
});

it("adds a decision with a fresh id and refuses a repeat of it", () => {
  const content = apply(emptyPlanContent, {
    type: "addDecision",
    decision: decisionDraft("Use retries"),
  });
  expect(content.decisions.map((decision) => decision.id)).toEqual(["D-1"]);
  const again = applyPlanChange(content, {
    type: "addDecision",
    decision: decisionDraft("use retries."),
  });
  expect(again).toMatchObject({ ok: false, reason: "duplicate" });
});

it("refuses a decision that revives a rejected approach, and says why", () => {
  const content = apply(emptyPlanContent, {
    type: "addRejected",
    text: "Use a global lock",
    reason: "It serializes every writer.",
  });
  const revived = applyPlanChange(content, {
    type: "addDecision",
    decision: decisionDraft("Use a global lock"),
  });
  expect(revived).toMatchObject({ ok: false, reason: "conflict" });
  expect(revived.ok ? "" : revived.message).toContain("It serializes every writer.");
});

it("refuses to reject an approach a decision already adopts", () => {
  const content = apply(emptyPlanContent, {
    type: "addDecision",
    decision: decisionDraft("Use retries"),
  });
  expect(
    applyPlanChange(content, { type: "addRejected", text: "Use retries", reason: "No." }),
  ).toMatchObject({
    ok: false,
    reason: "conflict",
  });
});

it("a step must refer to real decisions and real earlier steps", () => {
  const empty = applyPlanChange(emptyPlanContent, {
    type: "addStep",
    step: stepDraft("Build", { decisionRefs: ["D-7"] }),
  });
  expect(empty).toMatchObject({ ok: false, reason: "invalid" });
  const noDependency = applyPlanChange(emptyPlanContent, {
    type: "addStep",
    step: stepDraft("Build", { dependsOn: ["S-3"] }),
  });
  expect(noDependency).toMatchObject({ ok: false, reason: "invalid" });
});

it("resolving a question removes it, and an unknown question is not found", () => {
  const content = apply(emptyPlanContent, { type: "addQuestion", text: "Which database?" });
  expect(apply(content, { type: "resolveQuestion", questionId: "Q-1" }).openQuestions).toEqual([]);
  expect(applyPlanChange(content, { type: "resolveQuestion", questionId: "Q-9" })).toMatchObject({
    ok: false,
    reason: "not_found",
  });
});

it("approval needs a goal, steps, no open questions and checks on every step", () => {
  expect(approvalProblems(emptyPlanContent)).toEqual([
    "The plan has no goal.",
    "The plan has no steps.",
  ]);
  const withQuestion = apply(approvable(), { type: "addQuestion", text: "Which database?" });
  expect(approvalProblems(withQuestion).join(" ")).toContain("Q-1");
  expect(approvalProblems(approvable())).toEqual([]);
  const noChecks: PlanContent = {
    ...approvable(),
    steps: approvable().steps.map((step) => ({ ...step, checks: [] })),
  };
  expect(approvalProblems(noChecks).join(" ")).toContain("S-1 has no acceptance checks");
});

it("finds dangling references and dependency loops", () => {
  const content = approvable();
  const looped: PlanContent = {
    ...content,
    steps: content.steps.map((step) =>
      step.id === "S-1" ? { ...step, dependsOn: ["S-2"] } : step,
    ),
  };
  expect(structuralProblems(looped).join(" ")).toContain("loop");
  const dangling: PlanContent = {
    ...content,
    steps: content.steps.map((step) => ({ ...step, decisionRefs: ["D-9"] })),
  };
  expect(structuralProblems(dangling).join(" ")).toContain("D-9");
});

it("the plan index names decisions and steps without sending their detail", () => {
  let content = approvable();
  for (let index = 0; index < 40; index += 1) {
    content = apply(content, {
      type: "addDecision",
      decision: decisionDraft(
        `Decision number ${index}: ${"keep every boundary explicit ".repeat(8)}`,
      ),
    });
  }
  const index = renderPlanIndex({ version: 1, hash: versionHash(content), content });
  expect(index).toContain("- D-1: Use optimistic concurrency (why: It keeps writes idempotent.)");
  expect(index).toContain("- S-1: Add revision column");
  // Forty-one hard decisions cannot all fit: the section caps out and names the rest by id.
  expect(index).toContain("more hard decisions (");
  expect(index).toContain("dak_plan_get");
});

it("picks the running step first, then the first step whose dependencies finished", () => {
  const content = approvable();
  const states: ReadonlyArray<PlanStepState> = [pendingStepState("S-1"), pendingStepState("S-2")];
  expect(currentStep(content, states)?.id).toBe("S-1");
  const afterOne: ReadonlyArray<PlanStepState> = [
    { ...pendingStepState("S-1"), status: "done" },
    pendingStepState("S-2"),
  ];
  expect(currentStep(content, afterOne)?.id).toBe("S-2");
  const running: ReadonlyArray<PlanStepState> = [
    pendingStepState("S-1"),
    { ...pendingStepState("S-2"), status: "running" },
  ];
  expect(currentStep(content, running)?.id).toBe("S-2");
  expect(allStepsFinished(content, afterOne)).toBe(false);
  expect(
    allStepsFinished(content, [
      { ...pendingStepState("S-1"), status: "done" },
      { ...pendingStepState("S-2"), status: "skipped" },
    ]),
  ).toBe(true);
});

it("never presents a locked-phase step as current", () => {
  let content = approvable();
  content = apply(content, {
    type: "addStep",
    step: stepDraft("Later phase step", { phase: 2, dependsOn: ["S-2"] }),
  });
  const states: ReadonlyArray<PlanStepState> = [
    { ...pendingStepState("S-1"), status: "done" },
    { ...pendingStepState("S-2"), status: "done" },
    pendingStepState("S-3"),
  ];
  expect(currentStep(content, states, 1)).toBeNull();
  expect(currentStep(content, states, 2)?.id).toBe("S-3");
  expect(currentStep(content, states)?.id).toBe("S-3");
  const block = renderStepBlock({ content, states, approvedPhase: 1 });
  expect(block).toContain("No approved step can start yet");
  expect(block).not.toContain("Later phase step");
});

it("a new version keeps progress across wording changes and restarts steps whose execution shape changed", () => {
  const previous = approvable();
  const states: ReadonlyArray<PlanStepState> = [
    { ...pendingStepState("S-1"), status: "done", evidence: "tests pass" },
    { ...pendingStepState("S-2"), status: "running" },
  ];
  const reworded: PlanContent = {
    ...previous,
    steps: previous.steps.map((step) =>
      step.id === "S-2" ? { ...step, description: "A different description." } : step,
    ),
  };
  const kept = reconcileStepStates(previous, reworded, states);
  expect(kept[0]).toMatchObject({ stepId: "S-1", status: "done", evidence: "tests pass" });
  expect(kept[1]).toMatchObject({ stepId: "S-2", status: "running" });

  const rechecked: PlanContent = {
    ...previous,
    steps: previous.steps.map((step) =>
      step.id === "S-2"
        ? { ...step, checks: [{ type: "manual" as const, spec: "Confirm it by hand" }] }
        : step,
    ),
  };
  expect(reconcileStepStates(previous, rechecked, states)[1]).toMatchObject({
    stepId: "S-2",
    status: "pending",
  });
});

it("the plan index does not change while steps progress, so provider caches keep hitting it", () => {
  const content = approvable();
  const hash = versionHash(content);
  const index = renderPlanIndex({ version: 1, hash, content });
  const fresh = renderStepBlock({
    content,
    states: [pendingStepState("S-1"), pendingStepState("S-2")],
  });
  const later = renderStepBlock({
    content,
    states: [{ ...pendingStepState("S-1"), status: "done" }, pendingStepState("S-2")],
  });
  expect(fresh).toContain('<current-step id="S-1"');
  expect(later).toContain('<current-step id="S-2"');
  expect(renderPlanIndex({ version: 1, hash, content })).toBe(index);
  expect(index).not.toContain("progress");
  expect(index).toContain("dak_plan_request_deviation");
  // The step block carries the current step's own hard decisions in full.
  expect(fresh).toContain("D-1: Use optimistic concurrency (why: It keeps writes idempotent.)");
  expect(later).not.toContain("D-1: Use optimistic concurrency");
});

it("the plan index lists decisions by id and strength, and keeps rejected text for retrieval", () => {
  let content = approvable();
  content = apply(content, { type: "addConstraint", text: "No new dependencies" });
  content = apply(content, { type: "addNonGoal", text: "No UI work" });
  content = apply(content, {
    type: "addDecision",
    decision: decisionDraft("Prefer small functions", { strength: "soft" }),
  });
  content = apply(content, { type: "addRejected", text: "Use a global lock", reason: "Too slow." });
  const index = renderPlanIndex({ version: 2, hash: versionHash(content), content });
  expect(index).toContain("- D-1: Use optimistic concurrency (why: It keeps writes idempotent.)");
  expect(index).toContain("Preferences: D-2 (soft)");
  expect(index).not.toContain("Prefer small functions");
  // Global rules ride in the index; rejected approaches appear by title, reasons on retrieval.
  expect(index).toContain("- No new dependencies");
  expect(index).toContain("- No UI work");
  expect(index).toContain("- R-1: Use a global lock");
  expect(index).not.toContain("Too slow.");
});

it("repairs accepted entries: demote, remove, and edit by id", () => {
  let content = approvable();
  content = apply(content, { type: "addRejected", text: "Use a global lock", reason: "Too slow." });
  content = apply(content, { type: "addConstraint", text: "No new dependencies" });

  const demoted = apply(content, { type: "editDecision", decisionId: "D-1", strength: "soft" });
  expect(demoted.decisions[0]?.strength).toBe("soft");
  expect(
    applyPlanChange(content, { type: "editDecision", decisionId: "D-1", strength: "hard" }),
  ).toMatchObject({
    ok: false,
    reason: "invalid",
  });
  expect(
    applyPlanChange(content, { type: "editDecision", decisionId: "D-9", text: "x" }),
  ).toMatchObject({
    ok: false,
    reason: "not_found",
  });

  const removedDecision = apply(content, { type: "removeDecision", decisionId: "D-1" });
  expect(removedDecision.decisions).toEqual([]);
  expect(removedDecision.steps[0]?.decisionRefs).toEqual([]);

  const removedRejected = apply(content, { type: "removeRejected", rejectedId: "R-1" });
  expect(removedRejected.rejected).toEqual([]);

  const editedStep = apply(content, {
    type: "editStep",
    stepId: "S-1",
    scope: ["src/**"],
    checks: [{ type: "manual", spec: "Confirm the column exists" }],
  });
  expect(editedStep.steps[0]?.scope).toEqual(["src/**"]);
  expect(editedStep.steps[0]?.checks).toEqual([
    { type: "manual", spec: "Confirm the column exists" },
  ]);
  expect(
    applyPlanChange(content, { type: "editStep", stepId: "S-1", decisionRefs: ["D-9"] }),
  ).toMatchObject({ ok: false, reason: "invalid" });
  expect(
    applyPlanChange(content, { type: "editStep", stepId: "S-1", dependsOn: ["S-2"] }),
  ).toMatchObject({ ok: false, reason: "invalid" });

  const removedStep = apply(content, { type: "removeStep", stepId: "S-1" });
  expect(removedStep.steps.map((step) => step.id)).toEqual(["S-2"]);
  expect(removedStep.steps[0]?.dependsOn).toEqual([]);

  const removedItem = apply(content, {
    type: "removeListItem",
    section: "constraints",
    text: "No new dependencies",
  });
  expect(removedItem.constraints).toEqual([]);
  expect(
    applyPlanChange(content, { type: "removeListItem", section: "nonGoals", text: "Nope" }),
  ).toMatchObject({ ok: false, reason: "not_found" });
});

it("matches scope globs against changed paths", () => {
  expect(globMatches("src/**", "src/a/b.ts")).toBe(true);
  expect(globMatches("src/**", "src/a.ts")).toBe(true);
  expect(globMatches("src/**", "other/a.ts")).toBe(false);
  expect(globMatches("**/*.ts", "a.ts")).toBe(true);
  expect(globMatches("**/*.ts", "x/y/a.ts")).toBe(true);
  expect(globMatches("src/*.ts", "src/a.ts")).toBe(true);
  expect(globMatches("src/*.ts", "src/x/a.ts")).toBe(false);
  expect(globMatches("exact.txt", "exact.txt")).toBe(true);
  expect(scopeViolations([], ["any/thing.ts"])).toEqual([]);
  expect(scopeViolations(["src/**"], ["src/a.ts", "docs/b.md"])).toEqual(["docs/b.md"]);
});

it("the planning context carries the draft and what the user already dismissed", () => {
  const text = renderPlanningContext({
    rev: 3,
    content: approvable(),
    dismissed: ["Use a message queue"],
  });
  expect(text).toContain('status="drafting" rev="3"');
  expect(text).toContain("D-1 [hard]: Use optimistic concurrency");
  expect(text).toContain("Use a message queue");
  expect(text).toContain("dak_plan_propose");
  expect(text).toContain("not sent in full");
  expect(text).toContain("dak_plan_get");
});

it("hashes the same plan identically and a changed plan differently", () => {
  expect(versionHash(approvable())).toBe(versionHash(approvable()));
  expect(versionHash(approvable())).not.toBe(
    versionHash(apply(approvable(), { type: "addConstraint", text: "No new dependencies" })),
  );
});
