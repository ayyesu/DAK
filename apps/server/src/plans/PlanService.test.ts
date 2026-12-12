// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import {
  ProjectId,
  type PlanContent,
  type PlanDecisionDraft,
  type PlanSnapshot,
  type PlanStepDraft,
  ThreadId,
} from "@dak/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PlanService from "./PlanService.ts";

const threadId = ThreadId.make("thread:plan-a");
/** Workspace root the mocked project store reports; set by the check-running test. */
let currentRepoRoot = "";
const otherThreadId = ThreadId.make("thread:plan-b");

const layer = Layer.provideMerge(
  PlanService.layer.pipe(
    Layer.provide(
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        getThreadShell: (id) =>
          Effect.succeed(id === threadId || id === otherThreadId ? liveThreadShell(id) : null),
      }),
    ),
  ),
  SqlitePersistence.layerMemory,
);

const decision = (text: string, overrides: Partial<PlanDecisionDraft> = {}): PlanDecisionDraft => ({
  text,
  rationale: "It keeps writes idempotent.",
  principles: ["idempotency"],
  strength: "hard",
  alternativesConsidered: ["Locks"],
  ...overrides,
});

const step = (title: string, overrides: Partial<PlanStepDraft> = {}): PlanStepDraft => ({
  title,
  description: `Do ${title}.`,
  decisionRefs: [],
  scope: ["src/**"],
  checks: [{ type: "command", spec: "vp test run" }],
  dependsOn: [],
  ...overrides,
});

const planOf = (snapshot: PlanSnapshot) => {
  assert(snapshot.plan !== null, "expected a plan");
  return snapshot.plan;
};

const buildDraft = Effect.gen(function* () {
  const plans = yield* PlanService.PlanService;
  yield* plans.start(threadId);
  const changes = [
    { type: "setGoal", goal: "Add optimistic edits" },
    { type: "addDecision", decision: decision("Use optimistic concurrency") },
    { type: "addStep", step: step("Add revision column", { decisionRefs: ["D-1"] }) },
    { type: "addStep", step: step("Reject stale writes", { dependsOn: ["S-1"] }) },
  ] as const;
  for (const change of changes) {
    const { proposal } = yield* plans.propose(threadId, change);
    yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
  }
  return plans;
});

const approved = Effect.gen(function* () {
  const plans = yield* buildDraft;
  const snapshot = yield* plans.get(threadId);
  yield* plans.approve({ threadId, expectedRev: planOf(snapshot).rev });
  return plans;
});

it.effect("starts a draft once and refuses a thread that does not exist", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const first = planOf(yield* plans.start(threadId));
    const second = planOf(yield* plans.start(threadId));
    expect(first).toMatchObject({ status: "drafting", rev: 1, version: 0 });
    expect(second.createdAt).toBe(first.createdAt);
    const missing = yield* Effect.flip(plans.start(ThreadId.make("thread:missing")));
    expect(missing.reason).toBe("not_found");
  }).pipe(Effect.provide(layer)),
);

it.effect("starts a plan for a thread its first message has not created yet", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const future = ThreadId.make("thread:not-created-yet");
    const refused = yield* Effect.flip(plans.start(future));
    expect(refused.reason).toBe("not_found");

    const project = ProjectId.make("project:new-thread");
    const started = planOf(yield* plans.start(future, project));
    expect(started).toMatchObject({ status: "drafting", projectId: project });
    // The first turn creates the thread and then reads this plan.
    expect(yield* plans.contextFor(future)).toContain('status="drafting"');
    // Starting again, even without the project, returns the same plan.
    expect(planOf(yield* plans.start(future)).createdAt).toBe(started.createdAt);
  }).pipe(Effect.provide(layer)),
);

it.effect("a proposal changes nothing until the user accepts it", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    yield* plans.start(threadId);
    const { proposal } = yield* plans.propose(threadId, { type: "setGoal", goal: "Ship it" });
    const pending = yield* plans.get(threadId);
    expect(pending.proposals.map((entry) => entry.id)).toEqual([proposal.id]);
    expect(planOf(pending).content.goal).toBeNull();

    const accepted = yield* plans.resolveProposal({
      threadId,
      proposalId: proposal.id,
      resolution: "accept",
    });
    expect(planOf(accepted).content.goal).toBe("Ship it");
    expect(planOf(accepted).rev).toBe(2);
    expect(accepted.proposals).toEqual([]);
    // A retry of the same acceptance is not an error.
    yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
  }).pipe(Effect.provide(layer)),
);

it.effect("tells the agent when a proposal repeats, was dismissed, or revives a rejection", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    yield* plans.start(threadId);
    const change = { type: "addConstraint", text: "No new dependencies" } as const;
    const { proposal } = yield* plans.propose(threadId, change);
    expect((yield* Effect.flip(plans.propose(threadId, change))).reason).toBe("duplicate");

    yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "dismiss" });
    expect((yield* Effect.flip(plans.propose(threadId, change))).reason).toBe("duplicate");

    const rejected = yield* plans.propose(threadId, {
      type: "addRejected",
      text: "Use a global lock",
      reason: "It serializes every writer.",
    });
    yield* plans.resolveProposal({
      threadId,
      proposalId: rejected.proposal.id,
      resolution: "accept",
    });
    const revived = yield* Effect.flip(
      plans.propose(threadId, { type: "addDecision", decision: decision("Use a global lock") }),
    );
    expect(revived.reason).toBe("conflict");
    expect(revived.message).toContain("It serializes every writer.");
  }).pipe(Effect.provide(layer)),
);

it.effect("rejects a direct edit made against a stale revision", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const started = planOf(yield* plans.start(threadId));
    const content: PlanContent = { ...started.content, goal: "A new goal" };
    yield* plans.edit({ threadId, expectedRev: started.rev, content });
    const stale = yield* Effect.flip(plans.edit({ threadId, expectedRev: started.rev, content }));
    expect(stale.reason).toBe("conflict");
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses approval until the plan is complete, then freezes version 1", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const started = planOf(yield* plans.start(threadId));
    const early = yield* Effect.flip(plans.approve({ threadId, expectedRev: started.rev }));
    expect(early.reason).toBe("invalid");
    expect(early.message).toContain("no goal");

    const draft = planOf(yield* (yield* buildDraft).get(threadId));
    const frozen = planOf(yield* plans.approve({ threadId, expectedRev: draft.rev }));
    expect(frozen).toMatchObject({ status: "approved", version: 1 });
    expect(frozen.versionHash).toMatch(/^[0-9a-f]{12}$/);

    const edit = yield* Effect.flip(
      plans.edit({ threadId, expectedRev: frozen.rev, content: frozen.content }),
    );
    expect(edit.reason).toBe("state");
    const propose = yield* Effect.flip(plans.propose(threadId, { type: "addNonGoal", text: "x" }));
    expect(propose.reason).toBe("state");
  }).pipe(Effect.provide(layer)),
);

it.effect("a large plan approves, and the agent retrieves only the slice it asks for", () =>
  Effect.gen(function* () {
    const plans = yield* buildDraft;
    for (let index = 0; index < 3; index += 1) {
      const { proposal } = yield* plans.propose(threadId, {
        type: "addDecision",
        decision: decision(`Decision ${index}: ${"keep every boundary explicit ".repeat(8)}`),
      });
      yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
    }
    const rejected = yield* plans.propose(threadId, {
      type: "addRejected",
      text: "Use a global lock",
      reason: "Too slow.",
    });
    yield* plans.resolveProposal({
      threadId,
      proposalId: rejected.proposal.id,
      resolution: "accept",
    });
    const draft = planOf(yield* plans.get(threadId));
    // No size gate: the plan is retrieved on demand, so length alone never refuses approval.
    const frozen = planOf(yield* plans.approve({ threadId, expectedRev: draft.rev }));
    expect(frozen).toMatchObject({ status: "approved", version: 1 });

    const overview = yield* plans.getForAgent(threadId, {});
    expect(overview).toMatchObject({
      status: "approved",
      version: 1,
      goal: "Add optimistic edits",
    });
    expect(overview.decisions).toEqual([]);
    expect(overview.steps).toEqual([]);
    expect(overview.rejected).toEqual([]);

    const slice = yield* plans.getForAgent(threadId, {
      decisionIds: ["D-1"],
      stepIds: ["S-1"],
      includeRejected: true,
    });
    expect(slice.decisions.map((entry) => entry.id)).toEqual(["D-1"]);
    expect(slice.steps.map((entry) => entry.id)).toEqual(["S-1"]);
    expect(slice.stepStates.map((entry) => entry.stepId)).toEqual(["S-1"]);
    expect(slice.rejected.map((entry) => entry.text)).toEqual(["Use a global lock"]);

    const unknown = yield* Effect.flip(plans.getForAgent(threadId, { decisionIds: ["D-99"] }));
    expect(unknown.reason).toBe("invalid");
    expect(unknown.message).toContain("D-99");
  }).pipe(Effect.provide(layer)),
);

it.effect("runs command and file checks and enforces step scope at step done", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dak-plan-checks-"));
    currentRepoRoot = root;
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("git", [...args], { cwd: root, stdio: "ignore" });
    git("init", "-q");
    git("config", "user.email", "test@dak.codes");
    git("config", "user.name", "DAK Test");
    git("commit", "--allow-empty", "-qm", "init");

    const proposeAccept = (change: Parameters<typeof plans.propose>[1]) =>
      Effect.gen(function* () {
        const { proposal } = yield* plans.propose(threadId, change);
        yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
      });
    yield* plans.start(threadId);
    yield* proposeAccept({ type: "setGoal", goal: "Verify steps for real" });
    yield* proposeAccept({
      type: "addStep",
      step: step("Scoped step", {
        decisionRefs: [],
        scope: ["src/**"],
        checks: [
          { type: "command", spec: "node --version" },
          { type: "file", spec: "src/ok.txt" },
          { type: "manual", spec: "Looks fine" },
        ],
      }),
    });
    yield* proposeAccept({
      type: "addStep",
      step: step("Failing check step", {
        dependsOn: ["S-1"],
        checks: [{ type: "command", spec: "node fail.js" }],
      }),
    });
    const draft = planOf(yield* plans.get(threadId));
    yield* plans.approve({ threadId, expectedRev: draft.rev });

    yield* plans.startStep(threadId, { stepId: "S-1" });
    NodeFS.mkdirSync(NodePath.join(root, "src"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, "src", "ok.txt"), "ok");
    NodeFS.writeFileSync(NodePath.join(root, "outside.txt"), "nope");

    const refused = yield* Effect.flip(
      plans.finishStep(threadId, { stepId: "S-1", evidence: "done" }),
    );
    expect(refused.reason).toBe("invalid");
    expect(refused.message).toContain("outside.txt");

    NodeFS.rmSync(NodePath.join(root, "outside.txt"));
    const finished = planOf(yield* plans.finishStep(threadId, { stepId: "S-1", evidence: "done" }));
    const state = finished.stepStates.find((entry) => entry.stepId === "S-1");
    expect(state?.status).toBe("done");
    expect(state?.checkResults?.map((result) => result.status)).toEqual([
      "passed",
      "passed",
      "skipped",
    ]);

    NodeFS.writeFileSync(NodePath.join(root, "fail.js"), "process.exit(3);\n");
    yield* plans.startStep(threadId, { stepId: "S-2" });
    const failing = yield* Effect.flip(
      plans.finishStep(threadId, { stepId: "S-2", evidence: "done" }),
    );
    expect(failing.reason).toBe("invalid");
    expect(failing.message).toContain("Checks failed");
    const stillRunning = planOf(yield* plans.get(threadId));
    expect(stillRunning.stepStates.find((entry) => entry.stepId === "S-2")?.status).toBe("running");

    NodeFS.rmSync(root, { recursive: true, force: true });
  }).pipe(
    Effect.provide(
      Layer.provideMerge(
        PlanService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
              }),
              Layer.mock(ProjectStore.ProjectStoreV2)({
                getShell: () =>
                  Effect.suspend(() =>
                    Effect.succeed(Option.some({ workspaceRoot: currentRepoRoot } as never)),
                  ),
              }),
              NodeServices.layer,
            ),
          ),
        ),
        SqlitePersistence.layerMemory,
      ),
    ),
  ),
);

it.effect("steps in later phases cannot start until their phase is approved", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    yield* plans.start(threadId);
    const accept = (change: Parameters<typeof plans.propose>[1]) =>
      Effect.gen(function* () {
        const { proposal } = yield* plans.propose(threadId, change);
        yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
      });
    yield* accept({ type: "setGoal", goal: "Ship in two phases" });
    yield* accept({
      type: "addStep",
      step: step("Phase one step", { checks: [{ type: "manual", spec: "Confirm phase one" }] }),
    });
    yield* accept({
      type: "addStep",
      step: step("Phase two step", {
        phase: 2,
        dependsOn: ["S-1"],
        checks: [{ type: "manual", spec: "Confirm phase two" }],
      }),
    });
    const draft = planOf(yield* plans.get(threadId));
    const first = planOf(
      yield* plans.approve({ threadId, expectedRev: draft.rev, throughPhase: 1 }),
    );
    expect(first.approvedPhase).toBe(1);

    yield* plans.startStep(threadId, { stepId: "S-1" });
    yield* plans.finishStep(threadId, { stepId: "S-1", evidence: "phase one done" });
    const locked = yield* Effect.flip(plans.startStep(threadId, { stepId: "S-2" }));
    expect(locked.reason).toBe("state");
    expect(locked.message).toContain("phase 2");

    const executing = planOf(yield* plans.get(threadId));
    const second = planOf(
      yield* plans.approve({ threadId, expectedRev: executing.rev, throughPhase: 2 }),
    );
    expect(second.approvedPhase).toBe(2);
    expect(second.version).toBe(2);
    const started = planOf(yield* plans.startStep(threadId, { stepId: "S-2" }));
    expect(started.stepStates.find((entry) => entry.stepId === "S-2")?.status).toBe("running");
  }).pipe(Effect.provide(layer)),
);

it.effect("runs steps in order, one at a time, and completes the plan on the last one", () =>
  Effect.gen(function* () {
    const plans = yield* approved;

    const early = yield* Effect.flip(plans.startStep(threadId, { stepId: "S-2" }));
    expect(early.message).toContain("waits for S-1");
    const premature = yield* Effect.flip(
      plans.finishStep(threadId, { stepId: "S-1", evidence: "nothing yet" }),
    );
    expect(premature.message).toContain("dak_plan_step_start");

    const started = planOf(yield* plans.startStep(threadId, { stepId: "S-1" }));
    expect(started.status).toBe("executing");
    // Starting the same step again is a retry, not an error.
    yield* plans.startStep(threadId, { stepId: "S-1" });

    yield* plans.finishStep(threadId, { stepId: "S-1", evidence: "vp test run: 12 passed" });
    yield* plans.startStep(threadId, { stepId: "S-2" });
    const finished = planOf(
      yield* plans.finishStep(threadId, { stepId: "S-2", evidence: "vp test run: 15 passed" }),
    );
    expect(finished.status).toBe("completed");
    expect(finished.stepStates.map((state) => [state.stepId, state.status])).toEqual([
      ["S-1", "done"],
      ["S-2", "done"],
    ]);
    expect(finished.stepStates[0]?.evidence).toBe("vp test run: 12 passed");
  }).pipe(Effect.provide(layer)),
);

it.effect("the user can skip a step and put it back", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    yield* plans.controlStep({ threadId, stepId: "S-1", action: "skip" });
    const afterSkip = planOf(yield* plans.get(threadId));
    expect(afterSkip.stepStates[0]?.status).toBe("skipped");
    expect(afterSkip.status).toBe("executing");
    // A skipped dependency no longer blocks its dependent.
    yield* plans.startStep(threadId, { stepId: "S-2" });
    yield* plans.controlStep({ threadId, stepId: "S-2", action: "reset" });
    const reset = planOf(yield* plans.get(threadId));
    expect(reset.stepStates[1]?.status).toBe("pending");
  }).pipe(Effect.provide(layer)),
);

it.effect("a deviation waits for the user; approving with a revised plan mints version 2", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    yield* plans.startStep(threadId, { stepId: "S-1" });
    yield* plans.finishStep(threadId, { stepId: "S-1", evidence: "migration applied" });
    yield* plans.startStep(threadId, { stepId: "S-2" });

    const deviation = yield* plans.requestDeviation(threadId, {
      stepId: "S-2",
      summary: "The write path has no revision to compare.",
      proposedChange: "Add the revision to the row type first.",
      affectsDecisionIds: ["D-1"],
    });
    const waiting = yield* plans.get(threadId);
    expect(waiting.deviations.map((entry) => entry.id)).toEqual([deviation.id]);
    expect(yield* plans.contextFor(threadId)).toContain("plan-deviation-pending");

    const current = planOf(waiting);
    const revised: PlanContent = {
      ...current.content,
      steps: current.content.steps.map((entry) =>
        entry.id === "S-2"
          ? { ...entry, description: "Add the revision to the row type, then reject stale writes." }
          : entry,
      ),
    };
    const resolved = yield* plans.resolveDeviation({
      threadId,
      deviationId: deviation.id,
      resolution: "approve",
      content: revised,
    });
    const next = planOf(resolved);
    expect(next.version).toBe(2);
    expect(resolved.deviations).toEqual([]);
    // Finished work is not redone, and a wording-only revision keeps the
    // running step running instead of restarting it.
    expect(next.stepStates.map((state) => [state.stepId, state.status])).toEqual([
      ["S-1", "done"],
      ["S-2", "running"],
    ]);
    expect(yield* plans.contextFor(threadId)).not.toContain("plan-deviation-pending");
  }).pipe(Effect.provide(layer)),
);

it.effect("revising the plan and approving it answers the pending deviation", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    yield* plans.requestDeviation(threadId, {
      summary: "The column cannot be added online.",
      proposedChange: "Add it in a maintenance window.",
    });
    expect((yield* plans.get(threadId)).deviations).toHaveLength(1);

    yield* plans.revise(threadId);
    const draft = planOf(yield* plans.get(threadId));
    const next = yield* plans.approve({ threadId, expectedRev: draft.rev });
    expect(planOf(next).version).toBe(2);
    expect(next.deviations).toEqual([]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a rejected deviation leaves the version alone", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    const deviation = yield* plans.requestDeviation(threadId, {
      summary: "Blocked.",
      proposedChange: "Skip it.",
    });
    const resolved = yield* plans.resolveDeviation({
      threadId,
      deviationId: deviation.id,
      resolution: "reject",
      note: "Find another way.",
    });
    expect(planOf(resolved).version).toBe(1);
    expect(resolved.deviations).toEqual([]);
    const again = yield* Effect.flip(
      plans.resolveDeviation({ threadId, deviationId: deviation.id, resolution: "approve" }),
    );
    expect(again.reason).toBe("state");
  }).pipe(Effect.provide(layer)),
);

it.effect("revising reopens the draft, and approving again keeps finished steps done", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    yield* plans.startStep(threadId, { stepId: "S-1" });
    yield* plans.finishStep(threadId, { stepId: "S-1", evidence: "applied" });

    const revising = planOf(yield* plans.revise(threadId));
    expect(revising.status).toBe("drafting");
    const { proposal } = yield* plans.propose(threadId, {
      type: "addConstraint",
      text: "Keep the migration reversible",
    });
    yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "accept" });
    const draft = planOf(yield* plans.get(threadId));
    const next = planOf(yield* plans.approve({ threadId, expectedRev: draft.rev }));
    expect(next.version).toBe(2);
    expect(next.stepStates[0]?.status).toBe("done");
    expect(next.status).toBe("executing");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "hands the agent the draft while planning, the plan while executing, a reminder after",
  () =>
    Effect.gen(function* () {
      const plans = yield* PlanService.PlanService;
      expect(yield* plans.contextFor(threadId)).toBe("");

      yield* plans.start(threadId);
      const { proposal } = yield* plans.propose(threadId, {
        type: "addNonGoal",
        text: "No UI work",
      });
      yield* plans.resolveProposal({ threadId, proposalId: proposal.id, resolution: "dismiss" });
      const drafting = yield* plans.contextFor(threadId);
      expect(drafting).toContain('status="drafting"');
      expect(drafting).toContain("No UI work");

      yield* plans.discard(threadId);
      yield* buildDraft;
      const draft = planOf(yield* plans.get(threadId));
      const frozen = planOf(yield* plans.approve({ threadId, expectedRev: draft.rev }));
      const executing = yield* plans.contextFor(threadId);
      expect(executing).toContain(`<thread-plan version="1" hash="${frozen.versionHash}">`);
      expect(executing).toContain('<current-step id="S-1"');

      yield* plans.complete(threadId);
      const completed = yield* plans.contextFor(threadId);
      expect(completed).toContain('<thread-plan-complete version="1">');
      expect(completed).toContain("D-1 (hard)");
    }).pipe(Effect.provide(layer)),
);

it.effect("a plan belongs to one thread", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    const other = yield* plans.get(otherThreadId);
    expect(other.plan).toBeNull();
    expect(yield* plans.contextFor(otherThreadId)).toBe("");
    const refused = yield* Effect.flip(plans.startStep(otherThreadId, { stepId: "S-1" }));
    expect(refused.reason).toBe("not_found");
  }).pipe(Effect.provide(layer)),
);

it.effect("discarding removes the plan and everything attached to it", () =>
  Effect.gen(function* () {
    const plans = yield* approved;
    yield* plans.requestDeviation(threadId, { summary: "Blocked.", proposedChange: "Skip it." });
    const gone = yield* plans.discard(threadId);
    expect(gone).toEqual({ plan: null, proposals: [], deviations: [] });
    const restarted = planOf(yield* plans.start(threadId));
    expect(restarted).toMatchObject({ status: "drafting", version: 0, rev: 1 });
  }).pipe(Effect.provide(layer)),
);

it.effect("streams a snapshot first, then a fresh one after a change", () =>
  Effect.gen(function* () {
    const plans = yield* PlanService.PlanService;
    const snapshots = yield* plans.watch(threadId).pipe(
      // Starting the plan from inside the stream guarantees the subscription exists first.
      Stream.tap((snapshot) => (snapshot.plan === null ? plans.start(threadId) : Effect.void)),
      Stream.take(2),
      Stream.runCollect,
    );
    expect(snapshots.map((snapshot) => snapshot.plan?.status ?? null)).toEqual([null, "drafting"]);
  }).pipe(Effect.provide(layer)),
);
