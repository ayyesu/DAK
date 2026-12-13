import type { Plan, PlanContent, PlanSnapshot } from "@dak/contracts";
import { ProjectId, ThreadId } from "@dak/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  approvalBlockers,
  describePlanChange,
  withAddedStepCheck,
  withDecision,
  withGoal,
  withStep,
  withStepCheck,
  withTextAt,
  withoutDecision,
  withoutQuestion,
  withoutRejected,
  withoutStep,
  withoutStepCheck,
  withoutTextAt,
  approvedPhaseOf,
  planChipLabel,
  planMaxPhase,
  planNeedsAttention,
  planToMarkdown,
  planWarnings,
  planPhase,
  stepProgress,
  stepStatusOf,
} from "./PlanPanel.logic";

const content = (overrides: Partial<PlanContent> = {}): PlanContent => ({
  goal: "Add optimistic edits",
  nonGoals: [],
  constraints: [],
  decisions: [
    {
      id: "D-1",
      text: "Use optimistic concurrency",
      rationale: "Conflicts are rare.",
      principles: ["reversibility"],
      strength: "hard",
      alternativesConsidered: ["Locks"],
      sourceMessageId: null,
    },
  ],
  rejected: [],
  steps: [
    {
      id: "S-1",
      title: "Add revision column",
      description: "Migrate.",
      decisionRefs: ["D-1"],
      scope: [],
      checks: [{ type: "command", spec: "vp test run" }],
      dependsOn: [],
    },
    {
      id: "S-2",
      title: "Reject stale writes",
      description: "Compare revisions.",
      decisionRefs: [],
      scope: [],
      checks: [{ type: "manual", spec: "Try two tabs" }],
      dependsOn: ["S-1"],
    },
  ],
  openQuestions: [],
  ...overrides,
});

const plan = (overrides: Partial<Plan> = {}): Plan => ({
  threadId: ThreadId.make("thread:ui"),
  projectId: ProjectId.make("project:ui"),
  status: "drafting",
  rev: 1,
  version: 0,
  versionHash: null,
  content: content(),
  stepStates: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  approvedAt: null,
  ...overrides,
});

const snapshot = (overrides: Partial<PlanSnapshot> = {}): PlanSnapshot => ({
  plan: plan(),
  proposals: [],
  deviations: [],
  ...overrides,
});

describe("planPhase", () => {
  it("is none without a plan and the plan's status with one", () => {
    expect(planPhase(null)).toBe("none");
    expect(planPhase(snapshot({ plan: null }))).toBe("none");
    expect(planPhase(snapshot({ plan: plan({ status: "executing" }) }))).toBe("executing");
  });
});

describe("planChipLabel", () => {
  it("summarizes a draft by decisions and what waits for review", () => {
    expect(planChipLabel(snapshot())).toBe("Plan draft · 1 decision");
    const waiting = snapshot({
      proposals: [
        {
          id: "p1",
          threadId: ThreadId.make("thread:ui"),
          change: { type: "setGoal", goal: "x" },
          status: "pending",
          createdAt: "2026-01-01T00:00:00.000Z",
          resolvedAt: null,
        },
      ],
    });
    expect(planChipLabel(waiting)).toBe("Plan draft · 1 decision · 1 to review");
  });

  it("summarizes an approved plan by version and step progress", () => {
    const executing = snapshot({
      plan: plan({
        status: "executing",
        version: 3,
        stepStates: [
          { stepId: "S-1", status: "done", evidence: "ok", startedAt: null, completedAt: null },
        ],
      }),
    });
    expect(planChipLabel(executing)).toBe("Plan v3 · 1/2 steps");
  });

  it("is empty when there is no plan", () => {
    expect(planChipLabel(snapshot({ plan: null }))).toBe("");
  });
});

describe("step progress", () => {
  it("counts done and skipped steps as finished", () => {
    const value = plan({
      stepStates: [
        { stepId: "S-1", status: "skipped", evidence: null, startedAt: null, completedAt: null },
        { stepId: "S-2", status: "running", evidence: null, startedAt: null, completedAt: null },
      ],
    });
    expect(stepProgress(value)).toEqual({ finished: 1, total: 2 });
    expect(stepStatusOf(value, "S-2")).toBe("running");
    expect(stepStatusOf(value, "S-9")).toBe("pending");
  });
});

describe("planNeedsAttention", () => {
  it("is true only while a proposal or deviation waits", () => {
    expect(planNeedsAttention(null)).toBe(false);
    expect(planNeedsAttention(snapshot())).toBe(false);
    expect(
      planNeedsAttention(
        snapshot({
          deviations: [
            {
              id: "d1",
              threadId: ThreadId.make("thread:ui"),
              stepId: null,
              version: 1,
              summary: "Blocked",
              proposedChange: "Skip",
              affectsDecisionIds: [],
              status: "pending",
              resolutionNote: null,
              createdAt: "2026-01-01T00:00:00.000Z",
              resolvedAt: null,
            },
          ],
        }),
      ),
    ).toBe(true);
  });
});

describe("describePlanChange", () => {
  it("shows a decision with its reasoning so the user can judge it", () => {
    const described = describePlanChange({
      type: "addDecision",
      decision: {
        text: "Use retries",
        rationale: "Writes are idempotent.",
        principles: ["idempotency", "reversibility"],
        strength: "soft",
        alternativesConsidered: ["Fail fast"],
      },
    });
    expect(described.kind).toBe("Preference");
    expect(described.details).toEqual([
      "Why: Writes are idempotent.",
      "Principles: idempotency, reversibility",
      "Instead of: Fail fast",
    ]);
  });

  it("shows a step with its checks and scope", () => {
    const described = describePlanChange({
      type: "addStep",
      step: {
        title: "Migrate",
        description: "Add the column.",
        decisionRefs: [],
        scope: ["src/db/**"],
        checks: [{ type: "command", spec: "vp test run" }],
        dependsOn: [],
      },
    });
    expect(described.details).toContain("Check (command): vp test run");
    expect(described.details).toContain("Scope: src/db/**");
  });
});

describe("approvalBlockers", () => {
  it("lists what to fix, and nothing for a ready draft", () => {
    expect(approvalBlockers(content(), 0)).toEqual([]);
    expect(
      approvalBlockers(
        content({ goal: null, steps: [], openQuestions: [{ id: "Q-1", text: "Which db?" }] }),
        2,
      ),
    ).toEqual([
      "Set a goal.",
      "Add at least one step.",
      "Answer 1 open question.",
      "Review 2 proposals first.",
    ]);
  });
});

describe("planWarnings", () => {
  it("flags contradictory and near-duplicate hard decisions and unreferenced ones", () => {
    const warned = planWarnings(
      content({
        decisions: [
          {
            id: "D-1",
            text: "Always retry stale writes automatically",
            rationale: "Retries are safe.",
            principles: ["idempotency"],
            strength: "hard",
            alternativesConsidered: [],
            sourceMessageId: null,
          },
          {
            id: "D-2",
            text: "Never retry stale writes automatically",
            rationale: "Retries hide conflicts.",
            principles: ["reversibility"],
            strength: "hard",
            alternativesConsidered: [],
            sourceMessageId: null,
          },
          {
            id: "D-3",
            text: "Always retry stale writes automatically when safe",
            rationale: "Retries are safe.",
            principles: ["idempotency"],
            strength: "hard",
            alternativesConsidered: [],
            sourceMessageId: null,
          },
        ],
        steps: [
          {
            id: "S-1",
            title: "One",
            description: "First.",
            decisionRefs: ["D-1"],
            scope: [],
            checks: [{ type: "manual", spec: "check" }],
            dependsOn: [],
          },
        ],
      }),
    );
    expect(warned.join("\n")).toContain("D-1 and D-2 look contradictory");
    expect(warned.join("\n")).toContain("D-3 is a hard decision no step references");
    expect(planWarnings(content())).toEqual([]);
  });
});

describe("planToMarkdown and phases", () => {
  it("renders the plan with decisions, steps, checks, and evidence", () => {
    const markdown = planToMarkdown(plan());
    expect(markdown).toContain("# Add optimistic edits");
    expect(markdown).toContain("**D-1 (hard)**: Use optimistic concurrency");
    expect(markdown).toContain("### S-1: Add revision column");
    expect(markdown).toContain("- [command] vp test run");
  });

  it("derives the max and approved phases, defaulting legacy plans to fully approved", () => {
    const phased = content({
      steps: [
        {
          id: "S-1",
          title: "One",
          description: "First.",
          decisionRefs: [],
          scope: [],
          checks: [{ type: "manual", spec: "check" }],
          dependsOn: [],
        },
        {
          id: "S-2",
          title: "Two",
          description: "Second.",
          decisionRefs: [],
          scope: [],
          checks: [{ type: "manual", spec: "check" }],
          dependsOn: ["S-1"],
          phase: 3,
        },
      ],
    });
    expect(planMaxPhase(phased)).toBe(3);
    expect(approvedPhaseOf({ content: phased })).toBe(3);
    expect(approvedPhaseOf({ approvedPhase: 1, content: phased })).toBe(1);
  });
});

describe("draft edits", () => {
  it("setting the goal trims it, clears it when blank, and ignores a no-op", () => {
    const base = content();
    expect(withGoal(base, "  New goal ").goal).toBe("New goal");
    expect(withGoal(base, "   ").goal).toBeNull();
    expect(withGoal(base, "Add optimistic edits")).toBe(base);
  });

  it("edits and removes list text by position", () => {
    const base = content({ constraints: ["No new deps", "Keep it small"] });
    expect(withTextAt(base, "constraints", 1, " Keep it tiny ").constraints).toEqual([
      "No new deps",
      "Keep it tiny",
    ]);
    expect(withTextAt(base, "constraints", 1, "  ")).toBe(base);
    expect(withTextAt(base, "constraints", 9, "x")).toBe(base);
    expect(withoutTextAt(base, "constraints", 0).constraints).toEqual(["Keep it small"]);
    expect(withoutTextAt(base, "constraints", 5)).toBe(base);
  });

  it("changes a decision's text and strength, and refuses to blank it", () => {
    const base = content();
    const softened = withDecision(base, "D-1", { strength: "soft" });
    expect(softened.decisions[0]?.strength).toBe("soft");
    expect(withDecision(base, "D-1", { text: " " })).toBe(base);
    expect(withDecision(base, "D-1", { strength: "hard" })).toBe(base);
    expect(withDecision(base, "D-9", { strength: "soft" })).toBe(base);
  });

  it("removing a decision also removes it from the steps that used it", () => {
    const next = withoutDecision(content(), "D-1");
    expect(next.decisions).toEqual([]);
    expect(next.steps[0]?.decisionRefs).toEqual([]);
  });

  it("removing a step also removes it from the steps that waited for it", () => {
    const next = withoutStep(content(), "S-1");
    expect(next.steps.map((step) => step.id)).toEqual(["S-2"]);
    expect(next.steps[0]?.dependsOn).toEqual([]);
  });

  it("edits a step's wording and removes rejected items and questions", () => {
    const base = content({
      rejected: [{ id: "R-1", text: "Locks", reason: "Slow" }],
      openQuestions: [{ id: "Q-1", text: "Which db?" }],
    });
    expect(withStep(base, "S-1", { title: "Add column" }).steps[0]?.title).toBe("Add column");
    expect(withStep(base, "S-1", { title: "" })).toBe(base);
    expect(withoutRejected(base, "R-1").rejected).toEqual([]);
    expect(withoutQuestion(base, "Q-1").openQuestions).toEqual([]);
    expect(withoutQuestion(base, "Q-7")).toBe(base);
  });

  it("edits a step's checks, scope, and decision refs, refusing no-ops", () => {
    const base = content();
    const edited = withStepCheck(base, "S-1", 0, "vp test run apps/server/src/plans");
    expect(edited.steps[0]?.checks[0]?.spec).toBe("vp test run apps/server/src/plans");
    expect(withStepCheck(base, "S-1", 0, " vp test run ")).toBe(base);
    const removed = withoutStepCheck(
      content({
        steps: [
          {
            id: "S-1",
            title: "One",
            description: "First.",
            decisionRefs: [],
            scope: [],
            checks: [
              { type: "command", spec: "run a" },
              { type: "manual", spec: "check b" },
            ],
            dependsOn: [],
          },
        ],
      }),
      "S-1",
      0,
    );
    expect(removed.steps[0]?.checks).toEqual([{ type: "manual", spec: "check b" }]);
    // The last check cannot be removed: approval requires at least one.
    expect(withoutStepCheck(removed, "S-1", 0)).toBe(removed);
    const added = withAddedStepCheck(base, "S-1");
    expect(added.steps[0]?.checks.at(-1)).toEqual({ type: "manual", spec: "Describe the check" });

    const scoped = withStep(base, "S-1", { scope: ["src/**"], decisionRefs: [] });
    expect(scoped.steps[0]?.scope).toEqual(["src/**"]);
    expect(scoped.steps[0]?.decisionRefs).toEqual([]);
    expect(withStep(base, "S-1", { scope: [] })).toBe(base);
    expect(withStep(base, "S-1", { phase: 2 }).steps[0]?.phase).toBe(2);
    expect(withStep(base, "S-1", { phase: 1 })).toBe(base);
  });
});
