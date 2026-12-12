// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@dak/shared/hostProcess";
import {
  type Plan,
  type PlanCheckResult,
  PlanContent,
  PlanDeviation,
  PlanError,
  type PlanErrorReason,
  type PlanGetInput,
  type PlanGetResult,
  PlanProposal,
  PlanProposalChange,
  type PlanProposeResult,
  type PlanRequestDeviationInput,
  type PlanResolveDeviationInput,
  type PlanResolveProposalInput,
  PlanSnapshot,
  type PlanStep,
  PlanStepState,
  type PlanStepControlInput,
  type PlanStepDoneInput,
  type PlanStepStartInput,
  type ProjectId,
  type ThreadId,
} from "@dak/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { randomUuidV4 } from "../orchestration-v2/RandomUuid.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import {
  allStepsFinished,
  applyPlanChange,
  approvalProblems,
  emptyPlanContent,
  normalizePlanText,
  pendingStepState,
  proposalSubject,
  reconcileStepStates,
  renderPlanIndex,
  renderPlanningContext,
  renderStepBlock,
  scopeViolations,
  stepStateOf,
  structuralProblems,
  versionHash,
} from "./PlanLogic.ts";

/** More pending proposals than this means the agent is flooding the user, not curating. */
const PLAN_MAX_PENDING_PROPOSALS = 30;
const PLAN_MAX_PENDING_DEVIATIONS = 5;

interface PlanRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly status: string;
  readonly rev: number;
  readonly version: number;
  readonly version_hash: string | null;
  readonly content_json: string;
  readonly step_states_json: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly approved_at: string | null;
}

interface ProposalRow {
  readonly proposal_id: string;
  readonly thread_id: string;
  readonly change_json: string;
  readonly status: string;
  readonly created_at: string;
  readonly resolved_at: string | null;
}

interface DeviationRow {
  readonly deviation_id: string;
  readonly thread_id: string;
  readonly step_id: string | null;
  readonly version: number;
  readonly summary: string;
  readonly proposed_change: string;
  readonly affects_json: string;
  readonly status: string;
  readonly resolution_note: string | null;
  readonly created_at: string;
  readonly resolved_at: string | null;
}

const decodeContent = Schema.decodeUnknownEffect(Schema.fromJsonString(PlanContent));
const encodeContent = Schema.encodeSync(Schema.fromJsonString(PlanContent));
const decodeStates = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(PlanStepState)));
const encodeStates = Schema.encodeSync(Schema.fromJsonString(Schema.Array(PlanStepState)));
const decodeChange = Schema.decodeUnknownEffect(Schema.fromJsonString(PlanProposalChange));
const encodeChange = Schema.encodeSync(Schema.fromJsonString(PlanProposalChange));
const decodeIds = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const isPlanError = Schema.is(PlanError);
const encodeSnapshot = Schema.encodeSync(Schema.fromJsonString(PlanSnapshot));

const nowIso = Effect.map(DateTime.now, (now) => DateTime.formatIso(DateTime.toUtc(now)));

const planError = (reason: PlanErrorReason, message: string, threadId?: ThreadId) =>
  new PlanError({ message, reason, ...(threadId === undefined ? {} : { threadId }) });

const failWith = (reason: PlanErrorReason, message: string, threadId?: ThreadId) =>
  Effect.fail(planError(reason, message, threadId));

/** Storage and decode failures surface as one error the client can show. */
const toPlanError = (threadId?: ThreadId) => (cause: unknown) =>
  isPlanError(cause)
    ? cause
    : new PlanError({
        message: "The plan could not be read or saved.",
        reason: "internal",
        ...(threadId === undefined ? {} : { threadId }),
        cause,
      });

export class PlanService extends Context.Service<
  PlanService,
  {
    readonly get: (threadId: ThreadId) => Effect.Effect<PlanSnapshot, PlanError>;
    /** The slice of the plan the agent selected by id; never the whole plan unless it asks for every id. */
    readonly getForAgent: (
      threadId: ThreadId,
      input: PlanGetInput,
    ) => Effect.Effect<PlanGetResult, PlanError>;
    /** Snapshot on subscribe, then a fresh one whenever this thread's plan changes. */
    readonly watch: (threadId: ThreadId) => Stream.Stream<PlanSnapshot, PlanError>;
    /** Starts the thread's plan. `projectId` is for a thread its first message has not created yet. */
    readonly start: (
      threadId: ThreadId,
      projectId?: ProjectId | undefined,
    ) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly resolveProposal: (
      input: PlanResolveProposalInput,
    ) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly edit: (input: {
      readonly threadId: ThreadId;
      readonly expectedRev: number;
      readonly content: PlanContent;
    }) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly approve: (input: {
      readonly threadId: ThreadId;
      readonly expectedRev: number;
    }) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly revise: (threadId: ThreadId) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly complete: (threadId: ThreadId) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly discard: (threadId: ThreadId) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly controlStep: (input: PlanStepControlInput) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly resolveDeviation: (
      input: PlanResolveDeviationInput,
    ) => Effect.Effect<PlanSnapshot, PlanError>;
    /** The calls the agent makes about its own thread. */
    readonly propose: (
      threadId: ThreadId,
      change: PlanProposalChange,
    ) => Effect.Effect<PlanProposeResult, PlanError>;
    readonly requestDeviation: (
      threadId: ThreadId,
      input: PlanRequestDeviationInput,
    ) => Effect.Effect<PlanDeviation, PlanError>;
    readonly startStep: (
      threadId: ThreadId,
      input: PlanStepStartInput,
    ) => Effect.Effect<PlanSnapshot, PlanError>;
    readonly finishStep: (
      threadId: ThreadId,
      input: PlanStepDoneInput,
    ) => Effect.Effect<PlanSnapshot, PlanError>;
    /**
     * The text that goes in front of the user's message on a turn: the draft
     * while planning, the approved plan while executing, nothing otherwise.
     * It cannot fail; a turn must never be lost to a plan that cannot be read.
     */
    readonly contextFor: (threadId: ThreadId) => Effect.Effect<string>;
  }
>()("dak/plans/PlanService") {}

export const layer = Layer.effect(
  PlanService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projection = yield* ProjectionStore.ProjectionStoreV2;
    const changes = yield* PubSub.sliding<void>(1);
    const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

    const readRow = (threadId: ThreadId) =>
      sql<PlanRow>`SELECT * FROM thread_plans WHERE thread_id = ${threadId}`.pipe(
        Effect.map((rows) => rows[0] ?? null),
      );

    const decodeRow = (row: PlanRow) =>
      Effect.gen(function* () {
        const content = yield* decodeContent(row.content_json);
        const stepStates = yield* decodeStates(row.step_states_json);
        const plan: Plan = {
          threadId: row.thread_id as ThreadId,
          projectId: row.project_id as ProjectId,
          status: row.status as Plan["status"],
          rev: row.rev,
          version: row.version,
          versionHash: row.version_hash,
          content,
          stepStates,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          approvedAt: row.approved_at,
        };
        return plan;
      });

    const readPlan = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const row = yield* readRow(threadId);
        return row === null ? null : yield* decodeRow(row);
      });

    const requirePlan = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const plan = yield* readPlan(threadId);
        if (plan === null) {
          return yield* failWith(
            "not_found",
            "This thread has no plan. The user starts one with Plan first.",
            threadId,
          );
        }
        return plan;
      });

    const decodeProposal = (row: ProposalRow) =>
      Effect.map(decodeChange(row.change_json), (change) => ({
        id: row.proposal_id,
        threadId: row.thread_id as ThreadId,
        change,
        status: row.status as PlanProposal["status"],
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
      }));

    const decodeDeviation = (row: DeviationRow) =>
      Effect.map(decodeIds(row.affects_json), (affectsDecisionIds) => ({
        id: row.deviation_id,
        threadId: row.thread_id as ThreadId,
        stepId: row.step_id,
        version: row.version,
        summary: row.summary,
        proposedChange: row.proposed_change,
        affectsDecisionIds,
        status: row.status as PlanDeviation["status"],
        resolutionNote: row.resolution_note,
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
      }));

    /** A row that no longer decodes is skipped and logged; it must not blank the whole plan. */
    const decodeAll = <Row, A, E>(
      rows: ReadonlyArray<Row>,
      decode: (row: Row) => Effect.Effect<A, E>,
    ) =>
      Effect.forEach(rows, (row) =>
        decode(row).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Skipped an unreadable plan record", { cause }).pipe(Effect.as(null)),
          ),
        ),
      ).pipe(Effect.map((items) => items.filter((item): item is A => item !== null)));

    const readProposals = (threadId: ThreadId, status: "pending" | "dismissed") =>
      sql<ProposalRow>`
        SELECT * FROM thread_plan_proposals
        WHERE thread_id = ${threadId} AND status = ${status}
        ORDER BY created_at ASC, proposal_id ASC
      `.pipe(Effect.flatMap((rows) => decodeAll(rows, decodeProposal)));

    const readPendingDeviations = (threadId: ThreadId) =>
      sql<DeviationRow>`
        SELECT * FROM thread_plan_deviations
        WHERE thread_id = ${threadId} AND status = 'pending'
        ORDER BY created_at ASC, deviation_id ASC
      `.pipe(Effect.flatMap((rows) => decodeAll(rows, decodeDeviation)));

    const readSnapshot = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const plan = yield* readPlan(threadId);
        if (plan === null) return { plan: null, proposals: [], deviations: [] };
        const proposals = yield* readProposals(threadId, "pending");
        const deviations = yield* readPendingDeviations(threadId);
        return { plan, proposals, deviations };
      });

    const writePlan = (plan: Plan) =>
      sql`
        UPDATE thread_plans SET
          status = ${plan.status},
          rev = ${plan.rev},
          version = ${plan.version},
          version_hash = ${plan.versionHash},
          content_json = ${encodeContent(plan.content)},
          step_states_json = ${encodeStates(plan.stepStates)},
          updated_at = ${plan.updatedAt},
          approved_at = ${plan.approvedAt}
        WHERE thread_id = ${plan.threadId}
      `.pipe(Effect.asVoid);

    /** Where a plan stands once its steps are known: nothing started, in progress, or finished. */
    const settleStatus = (plan: Plan): Plan["status"] => {
      if (plan.status === "drafting") return "drafting";
      if (allStepsFinished(plan.content, plan.stepStates)) return "completed";
      return plan.stepStates.some((state) => state.status !== "pending") ? "executing" : "approved";
    };

    const finish = (threadId: ThreadId) =>
      notifyChanged.pipe(Effect.andThen(readSnapshot(threadId)));

    /** Runs a mutation atomically and returns the thread's fresh snapshot. */
    const mutate = <A, E>(
      threadId: ThreadId,
      body: Effect.Effect<A, E>,
    ): Effect.Effect<PlanSnapshot, PlanError> =>
      sql
        .withTransaction(body)
        .pipe(Effect.andThen(finish(threadId)), Effect.mapError(toPlanError(threadId)));

    const stepOf = (plan: Plan, stepId: string) =>
      plan.content.steps.find((step) => step.id === stepId);

    const requireStep = (plan: Plan, stepId: string) => {
      const step = stepOf(plan, stepId);
      return step === undefined
        ? failWith("not_found", `${stepId} is not a step of this plan.`, plan.threadId)
        : Effect.succeed(step);
    };

    const requireStatus = (plan: Plan, allowed: ReadonlyArray<Plan["status"]>, hint: string) =>
      allowed.includes(plan.status)
        ? Effect.void
        : failWith("state", `The plan is ${plan.status}. ${hint}`, plan.threadId);

    // Check execution and scope enforcement need a process spawner and the
    // project store; both are optional layers so runtimes and tests without
    // them still complete steps, recording checks as skipped instead of run.
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    const hostPlatform = yield* HostProcessPlatform;
    const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);

    const workspaceCwd = (plan: Plan) =>
      Effect.gen(function* () {
        const shell = yield* projection.getThreadShell(plan.threadId).pipe(Effect.option);
        const worktreePath = Option.isSome(shell) ? shell.value?.worktreePath : null;
        if (worktreePath) return worktreePath;
        if (Option.isNone(projects)) return null;
        const project = yield* projects.value
          .getShell(plan.projectId)
          .pipe(Effect.catch(() => Effect.succeed(Option.none())));
        return Option.isSome(project) ? project.value.workspaceRoot : null;
      });

    interface ProcessOutcome {
      readonly exitCode: number | null;
      readonly stdout: string;
      readonly stderr: string;
      readonly timedOut: boolean;
    }

    const runProcess = (
      command: string,
      args: ReadonlyArray<string>,
      cwd: string,
      timeoutMs: number,
    ): Effect.Effect<ProcessOutcome> =>
      Effect.gen(function* () {
        if (Option.isNone(spawner)) {
          return { exitCode: null, stdout: "", stderr: "no process runner", timedOut: false };
        }
        const outcome = yield* Effect.scoped(
          Effect.gen(function* () {
            const child = yield* spawner.value
              .spawn(ChildProcess.make(command, [...args], { cwd }))
              .pipe(Effect.catch(() => Effect.succeed(null)));
            if (child === null) {
              return { exitCode: null, stdout: "", stderr: "failed to spawn", timedOut: false };
            }
            const collect = (stream: typeof child.stdout) => {
              const decoder = new TextDecoder();
              let text = "";
              return Stream.runForEach(stream, (chunk) =>
                Effect.sync(() => {
                  if (text.length < 8192) text += decoder.decode(chunk, { stream: true });
                }),
              ).pipe(
                Effect.map(() => text),
                Effect.catch(() => Effect.succeed(text)),
              );
            };
            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                collect(child.stdout),
                collect(child.stderr),
                child.exitCode.pipe(
                  Effect.catch(() => Effect.succeed(null)),
                  Effect.map((code) => (typeof code === "number" ? code : null)),
                ),
              ],
              { concurrency: "unbounded" },
            );
            return { exitCode, stdout, stderr, timedOut: false };
          }),
        ).pipe(Effect.timeoutOption(timeoutMs));
        return Option.isSome(outcome)
          ? outcome.value
          : { exitCode: null, stdout: "", stderr: "", timedOut: true };
      });

    const shellInvocation = (spec: string) =>
      hostPlatform === "win32"
        ? { command: "cmd.exe", args: ["/d", "/s", "/c", spec] }
        : { command: "sh", args: ["-c", spec] };

    const CHECK_TIMEOUT_MS = 180_000;
    const GIT_TIMEOUT_MS = 30_000;

    /** Runs a step's checks server-side. Manual checks are recorded as reported, never run. */
    const runChecks = (step: PlanStep, cwd: string | null) =>
      Effect.forEach(
        step.checks,
        (check): Effect.Effect<PlanCheckResult> =>
          Effect.gen(function* () {
            const base = { type: check.type, spec: check.spec };
            if (check.type === "manual") {
              return {
                ...base,
                status: "skipped" as const,
                detail: "Manual check — reported by the agent, not run by DAK.",
              };
            }
            if (cwd === null) {
              return {
                ...base,
                status: "skipped" as const,
                detail: "Not run: no workspace for this thread.",
              };
            }
            if (check.type === "file") {
              const exists = NodeFS.existsSync(NodePath.resolve(cwd, check.spec));
              return exists
                ? { ...base, status: "passed" as const, detail: "Exists." }
                : { ...base, status: "failed" as const, detail: `Missing: ${check.spec}` };
            }
            if (Option.isNone(spawner)) {
              return {
                ...base,
                status: "skipped" as const,
                detail: "Not run: no process runner available.",
              };
            }
            const invocation = shellInvocation(check.spec);
            const outcome = yield* runProcess(
              invocation.command,
              invocation.args,
              cwd,
              CHECK_TIMEOUT_MS,
            );
            const tail = `${outcome.stdout}\n${outcome.stderr}`.trim().slice(-500);
            if (outcome.timedOut) {
              return {
                ...base,
                status: "failed" as const,
                detail: `Timed out after ${CHECK_TIMEOUT_MS / 1000}s.`,
              };
            }
            if (outcome.exitCode === 0) {
              return { ...base, status: "passed" as const, detail: tail === "" ? "Exit 0." : tail };
            }
            return {
              ...base,
              status: "failed" as const,
              detail: `Exited ${outcome.exitCode ?? "without a code"}${tail === "" ? "." : `: ${tail}`}`,
            };
          }),
        { concurrency: 1 },
      );

    const gitHead = (cwd: string) =>
      Effect.gen(function* () {
        if (Option.isNone(spawner)) return null;
        const outcome = yield* runProcess("git", ["rev-parse", "HEAD"], cwd, GIT_TIMEOUT_MS);
        if (outcome.exitCode !== 0) return null;
        const head = outcome.stdout.trim().split("\n")[0]?.trim() ?? "";
        return head === "" ? null : head;
      });

    const changedFilesSince = (cwd: string, baseRef: string) =>
      Effect.gen(function* () {
        if (Option.isNone(spawner)) return [] as ReadonlyArray<string>;
        const diff = yield* runProcess(
          "git",
          ["diff", "--name-only", "-z", baseRef],
          cwd,
          GIT_TIMEOUT_MS,
        );
        const untracked = yield* runProcess(
          "git",
          ["ls-files", "--others", "--exclude-standard", "-z"],
          cwd,
          GIT_TIMEOUT_MS,
        );
        const parse = (text: string) =>
          text
            .split("\0")
            .map((entry) => entry.trim().replaceAll("\\", "/"))
            .filter((entry) => entry !== "");
        return Array.from(new Set([...parse(diff.stdout), ...parse(untracked.stdout)]));
      });

    const hasApprovedDeviationSince = (
      threadId: ThreadId,
      stepId: string,
      since: string | null,
    ) => {
      if (since === null) return Effect.succeed(false);
      return sql<{ readonly deviation_id: string }>`
        SELECT deviation_id FROM thread_plan_deviations
        WHERE thread_id = ${threadId} AND step_id = ${stepId} AND status = 'approved'
          AND resolved_at >= ${since}
        LIMIT 1
      `.pipe(Effect.map((rows) => rows.length > 0));
    };

    /** Freezes `content` as the next version and settles step progress against it. */
    const freezeVersion = (plan: Plan, content: PlanContent, at: string) =>
      Effect.gen(function* () {
        const problems = approvalProblems(content);
        if (problems.length > 0) {
          return yield* failWith("invalid", problems.join(" "), plan.threadId);
        }
        const previousRows = yield* sql<{ readonly content_json: string }>`
          SELECT content_json FROM thread_plan_versions
          WHERE thread_id = ${plan.threadId} AND version = ${plan.version}
        `;
        const previous =
          previousRows[0] === undefined
            ? emptyPlanContent
            : yield* decodeContent(previousRows[0].content_json);
        const version = plan.version + 1;
        const hash = versionHash(content);
        yield* sql`
          INSERT INTO thread_plan_versions
            (thread_id, version, version_hash, content_json, approved_at)
          VALUES (${plan.threadId}, ${version}, ${hash}, ${encodeContent(content)}, ${at})
        `;
        const stepStates = reconcileStepStates(previous, content, plan.stepStates);
        const frozen: Plan = {
          ...plan,
          content,
          stepStates,
          version,
          versionHash: hash,
          approvedAt: at,
          rev: plan.rev + 1,
          updatedAt: at,
          status: "approved",
        };
        const next: Plan = { ...frozen, status: settleStatus(frozen) };
        yield* writePlan(next);
        return next;
      });

    const get: PlanService["Service"]["get"] = (threadId) =>
      readSnapshot(threadId).pipe(Effect.mapError(toPlanError(threadId)));

    const getForAgent: PlanService["Service"]["getForAgent"] = (threadId, input) =>
      Effect.gen(function* () {
        const plan = yield* readPlan(threadId);
        if (plan === null) {
          return {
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
          };
        }
        const { content } = plan;
        const unknownDecision = (input.decisionIds ?? []).find(
          (id) => !content.decisions.some((decision) => decision.id === id),
        );
        if (unknownDecision !== undefined) {
          return yield* failWith(
            "invalid",
            `${unknownDecision} is not a decision of this plan.`,
            threadId,
          );
        }
        const unknownStep = (input.stepIds ?? []).find(
          (id) => !content.steps.some((step) => step.id === id),
        );
        if (unknownStep !== undefined) {
          return yield* failWith("invalid", `${unknownStep} is not a step of this plan.`, threadId);
        }
        const proposals = yield* readProposals(threadId, "pending");
        const deviations = yield* readPendingDeviations(threadId);
        return {
          status: plan.status,
          version: plan.version,
          goal: content.goal,
          constraints: content.constraints,
          nonGoals: content.nonGoals,
          decisions: content.decisions.filter((decision) =>
            (input.decisionIds ?? []).includes(decision.id),
          ),
          rejected: input.includeRejected === true ? content.rejected : [],
          steps: content.steps.filter((step) => (input.stepIds ?? []).includes(step.id)),
          stepStates: plan.stepStates.filter((state) =>
            (input.stepIds ?? []).includes(state.stepId),
          ),
          proposals,
          deviations,
        };
      }).pipe(Effect.mapError(toPlanError(threadId)));

    const watch: PlanService["Service"]["watch"] = (threadId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          const last = yield* Ref.make<string | null>(null);
          const emitIfChanged: Effect.Effect<PlanSnapshot | null, PlanError> = Effect.gen(
            function* () {
              const snapshot: PlanSnapshot = yield* readSnapshot(threadId).pipe(
                Effect.mapError(toPlanError(threadId)),
              );
              const fingerprint = encodeSnapshot(snapshot);
              if ((yield* Ref.get(last)) === fingerprint) return null;
              yield* Ref.set(last, fingerprint);
              return snapshot;
            },
          );
          return Stream.concat(
            Stream.fromEffect(emitIfChanged),
            Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => emitIfChanged)),
          ).pipe(Stream.filter((snapshot): snapshot is PlanSnapshot => snapshot !== null));
        }),
      );

    const start: PlanService["Service"]["start"] = (threadId, requestedProjectId) =>
      mutate(
        threadId,
        Effect.gen(function* () {
          if ((yield* readRow(threadId)) !== null) return;
          const shell = yield* projection.getThreadShell(threadId);
          const projectId = shell?.projectId ?? requestedProjectId;
          if (projectId === undefined) {
            return yield* failWith(
              "not_found",
              "This thread does not exist yet. Start its plan with the project it will belong to.",
              threadId,
            );
          }
          const at = yield* nowIso;
          yield* sql`
            INSERT INTO thread_plans
              (thread_id, project_id, status, rev, version, version_hash,
               content_json, step_states_json, created_at, updated_at, approved_at)
            VALUES
              (${threadId}, ${projectId}, 'drafting', 1, 0, NULL,
               ${encodeContent(emptyPlanContent)}, ${encodeStates([])}, ${at}, ${at}, NULL)
          `;
        }),
      );

    const resolveProposal: PlanService["Service"]["resolveProposal"] = (input) =>
      mutate(
        input.threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(input.threadId);
          const rows = yield* sql<ProposalRow>`
            SELECT * FROM thread_plan_proposals
            WHERE proposal_id = ${input.proposalId} AND thread_id = ${input.threadId}
          `;
          const row = rows[0];
          if (row === undefined) {
            return yield* failWith("not_found", "That proposal no longer exists.", input.threadId);
          }
          const wanted = input.resolution === "accept" ? "accepted" : "dismissed";
          // Resolving twice to the same outcome is a retry, not an error.
          if (row.status === wanted) return;
          if (row.status !== "pending") {
            return yield* failWith(
              "state",
              `That proposal was already ${row.status}.`,
              input.threadId,
            );
          }
          const at = yield* nowIso;
          if (input.resolution === "accept") {
            yield* requireStatus(plan, ["drafting"], "Revise it before accepting more changes.");
            const change = yield* decodeChange(row.change_json);
            const applied = applyPlanChange(plan.content, change);
            if (!applied.ok)
              return yield* failWith(applied.reason, applied.message, input.threadId);
            yield* writePlan({ ...plan, content: applied.value, rev: plan.rev + 1, updatedAt: at });
          }
          yield* sql`
            UPDATE thread_plan_proposals
            SET status = ${wanted}, resolved_at = ${at}
            WHERE proposal_id = ${input.proposalId}
          `;
        }),
      );

    const edit: PlanService["Service"]["edit"] = (input) =>
      mutate(
        input.threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(input.threadId);
          yield* requireStatus(plan, ["drafting"], "Revise it to change it.");
          if (plan.rev !== input.expectedRev) {
            return yield* failWith(
              "conflict",
              "The plan changed since you opened it. Reload it and make the edit again.",
              input.threadId,
            );
          }
          const problems = structuralProblems(input.content);
          if (problems.length > 0) {
            return yield* failWith("invalid", problems.join(" "), input.threadId);
          }
          const at = yield* nowIso;
          yield* writePlan({ ...plan, content: input.content, rev: plan.rev + 1, updatedAt: at });
        }),
      );

    const approve: PlanService["Service"]["approve"] = (input) =>
      mutate(
        input.threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(input.threadId);
          yield* requireStatus(plan, ["drafting"], "Only a draft can be approved.");
          if (plan.rev !== input.expectedRev) {
            return yield* failWith(
              "conflict",
              "The plan changed since you reviewed it. Review it again before approving.",
              input.threadId,
            );
          }
          const at = yield* nowIso;
          const frozen = yield* freezeVersion(plan, plan.content, at);
          // A revised plan answers the deviation requests that led to it: the
          // user changed the plan itself, so there is nothing left to waive.
          yield* sql`
            UPDATE thread_plan_deviations
            SET status = 'approved',
                resolution_note = ${`Resolved by plan version ${frozen.version}.`},
                resolved_at = ${at}
            WHERE thread_id = ${input.threadId} AND status = 'pending'
          `;
        }),
      );

    const revise: PlanService["Service"]["revise"] = (threadId) =>
      mutate(
        threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(threadId);
          yield* requireStatus(
            plan,
            ["approved", "executing", "completed"],
            "It is already a draft.",
          );
          const at = yield* nowIso;
          yield* writePlan({ ...plan, status: "drafting", rev: plan.rev + 1, updatedAt: at });
        }),
      );

    const complete: PlanService["Service"]["complete"] = (threadId) =>
      mutate(
        threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(threadId);
          if (plan.status === "completed") return;
          yield* requireStatus(plan, ["approved", "executing"], "Approve it before closing it.");
          const at = yield* nowIso;
          yield* writePlan({ ...plan, status: "completed", updatedAt: at });
        }),
      );

    const discard: PlanService["Service"]["discard"] = (threadId) =>
      mutate(
        threadId,
        Effect.gen(function* () {
          yield* sql`DELETE FROM thread_plans WHERE thread_id = ${threadId}`;
          yield* sql`DELETE FROM thread_plan_versions WHERE thread_id = ${threadId}`;
          yield* sql`DELETE FROM thread_plan_proposals WHERE thread_id = ${threadId}`;
          yield* sql`DELETE FROM thread_plan_deviations WHERE thread_id = ${threadId}`;
        }),
      );

    const withStepState = (
      plan: Plan,
      stepId: string,
      update: (state: PlanStepState) => PlanStepState,
      at: string,
    ): Plan => {
      const stepStates = plan.content.steps.map((step) => {
        const state = stepStateOf(plan.stepStates, step.id) ?? pendingStepState(step.id);
        return step.id === stepId ? update(state) : state;
      });
      const updated: Plan = { ...plan, stepStates, updatedAt: at };
      return { ...updated, status: settleStatus(updated) };
    };

    const controlStep: PlanService["Service"]["controlStep"] = (input) =>
      mutate(
        input.threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(input.threadId);
          yield* requireStatus(
            plan,
            ["approved", "executing", "completed"],
            "Steps are controlled once the plan is approved.",
          );
          yield* requireStep(plan, input.stepId);
          const at = yield* nowIso;
          const next = withStepState(
            plan,
            input.stepId,
            (state) =>
              input.action === "skip"
                ? { ...state, status: "skipped", completedAt: at }
                : { ...pendingStepState(state.stepId) },
            at,
          );
          yield* writePlan(next);
        }),
      );

    const resolveDeviation: PlanService["Service"]["resolveDeviation"] = (input) =>
      mutate(
        input.threadId,
        Effect.gen(function* () {
          const plan = yield* requirePlan(input.threadId);
          const rows = yield* sql<DeviationRow>`
            SELECT * FROM thread_plan_deviations
            WHERE deviation_id = ${input.deviationId} AND thread_id = ${input.threadId}
          `;
          const row = rows[0];
          if (row === undefined) {
            return yield* failWith("not_found", "That deviation no longer exists.", input.threadId);
          }
          const wanted = input.resolution === "approve" ? "approved" : "rejected";
          if (row.status === wanted) return;
          if (row.status !== "pending") {
            return yield* failWith(
              "state",
              `That deviation was already ${row.status}.`,
              input.threadId,
            );
          }
          const at = yield* nowIso;
          if (input.resolution === "approve" && input.content !== undefined) {
            yield* requireStatus(
              plan,
              ["approved", "executing"],
              "A revised plan can only follow an approved version.",
            );
            const revised = input.content;
            // A revised plan mints the next version from the content the user
            // reviewed; step progress carries over for steps left unchanged.
            yield* freezeVersion(plan, revised, at);
          }
          yield* sql`
            UPDATE thread_plan_deviations
            SET status = ${wanted}, resolution_note = ${input.note ?? null}, resolved_at = ${at}
            WHERE deviation_id = ${input.deviationId}
          `;
        }),
      );

    const subjectKey = (change: PlanProposalChange) =>
      `${change.type}:${normalizePlanText(proposalSubject(change))}`;

    const propose: PlanService["Service"]["propose"] = (threadId, change) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const plan = yield* requirePlan(threadId);
            yield* requireStatus(
              plan,
              ["drafting"],
              "The approved plan changes through dak_plan_request_deviation, not proposals.",
            );
            // Trying the change against the draft now returns duplicates and
            // conflicts to the agent, so the user never reviews a refused card.
            const trial = applyPlanChange(plan.content, change);
            if (!trial.ok) return yield* failWith(trial.reason, trial.message, threadId);

            const pending = yield* readProposals(threadId, "pending");
            if (pending.length >= PLAN_MAX_PENDING_PROPOSALS) {
              return yield* failWith(
                "state",
                "Too many proposals are waiting for the user. Wait for them to be reviewed.",
                threadId,
              );
            }
            const dismissed = yield* readProposals(threadId, "dismissed");
            const key = subjectKey(change);
            if ([...pending, ...dismissed].some((entry) => subjectKey(entry.change) === key)) {
              return yield* failWith(
                "duplicate",
                "That proposal is already waiting for the user, or the user dismissed it.",
                threadId,
              );
            }
            const at = yield* nowIso;
            const proposal: PlanProposal = {
              id: `plan-proposal:${yield* randomUuidV4}`,
              threadId,
              change,
              status: "pending",
              createdAt: at,
              resolvedAt: null,
            };
            yield* sql`
              INSERT INTO thread_plan_proposals
                (proposal_id, thread_id, change_json, status, created_at, resolved_at)
              VALUES (${proposal.id}, ${threadId}, ${encodeChange(change)}, 'pending', ${at}, NULL)
            `;
            return { proposal } satisfies PlanProposeResult;
          }),
        )
        .pipe(
          Effect.tap(() => notifyChanged),
          Effect.mapError(toPlanError(threadId)),
        );

    const requestDeviation: PlanService["Service"]["requestDeviation"] = (threadId, input) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const plan = yield* requirePlan(threadId);
            yield* requireStatus(
              plan,
              ["approved", "executing"],
              "There is no approved plan to deviate from.",
            );
            if (input.stepId !== undefined) yield* requireStep(plan, input.stepId);
            const decisionIds = new Set(plan.content.decisions.map((decision) => decision.id));
            const unknown = (input.affectsDecisionIds ?? []).find((id) => !decisionIds.has(id));
            if (unknown !== undefined) {
              return yield* failWith("invalid", `${unknown} is not a decision.`, threadId);
            }
            const pending = yield* readPendingDeviations(threadId);
            if (pending.length >= PLAN_MAX_PENDING_DEVIATIONS) {
              return yield* failWith(
                "state",
                "Deviation requests are already waiting for the user. Wait for an answer.",
                threadId,
              );
            }
            const at = yield* nowIso;
            const deviation: PlanDeviation = {
              id: `plan-deviation:${yield* randomUuidV4}`,
              threadId,
              stepId: input.stepId ?? null,
              version: plan.version,
              summary: input.summary,
              proposedChange: input.proposedChange,
              affectsDecisionIds: input.affectsDecisionIds ?? [],
              status: "pending",
              resolutionNote: null,
              createdAt: at,
              resolvedAt: null,
            };
            yield* sql`
              INSERT INTO thread_plan_deviations
                (deviation_id, thread_id, step_id, version, summary, proposed_change,
                 affects_json, status, resolution_note, created_at, resolved_at)
              VALUES
                (${deviation.id}, ${threadId}, ${deviation.stepId}, ${deviation.version},
                 ${deviation.summary}, ${deviation.proposedChange},
                 ${encodeIds(deviation.affectsDecisionIds)}, 'pending', NULL, ${at}, NULL)
            `;
            return deviation;
          }),
        )
        .pipe(
          Effect.tap(() => notifyChanged),
          Effect.mapError(toPlanError(threadId)),
        );

    const startStep: PlanService["Service"]["startStep"] = (threadId, input) =>
      Effect.gen(function* () {
        // Capture HEAD before the transaction so finishing can diff against it.
        const before = yield* readPlan(threadId);
        const cwd = before === null ? null : yield* workspaceCwd(before);
        const baseRef = cwd === null ? null : yield* gitHead(cwd);
        return yield* mutate(
          threadId,
          Effect.gen(function* () {
            const plan = yield* requirePlan(threadId);
            yield* requireStatus(
              plan,
              ["approved", "executing"],
              "Steps start once the user approves the plan.",
            );
            const step = yield* requireStep(plan, input.stepId);
            const state = stepStateOf(plan.stepStates, step.id) ?? pendingStepState(step.id);
            if (state.status === "running") return;
            if (state.status !== "pending") {
              return yield* failWith("state", `${step.id} is already ${state.status}.`, threadId);
            }
            const blocker = step.dependsOn.find((id) => {
              const status = stepStateOf(plan.stepStates, id)?.status ?? "pending";
              return status !== "done" && status !== "skipped";
            });
            if (blocker !== undefined) {
              return yield* failWith(
                "state",
                `${step.id} waits for ${blocker}. Finish that step first.`,
                threadId,
              );
            }
            const running = plan.stepStates.find((entry) => entry.status === "running");
            if (running !== undefined) {
              return yield* failWith(
                "state",
                `${running.stepId} is still running. Finish it with dak_plan_step_done first.`,
                threadId,
              );
            }
            const at = yield* nowIso;
            yield* writePlan(
              withStepState(
                plan,
                step.id,
                (entry) => ({ ...entry, status: "running", startedAt: at, baseRef }),
                at,
              ),
            );
          }),
        );
      }).pipe(Effect.mapError(toPlanError(threadId)));

    const finishStep: PlanService["Service"]["finishStep"] = (threadId, input) =>
      Effect.gen(function* () {
        // Checks run and scope is enforced before the transaction, outside any
        // database lock; a refusal leaves the step running so the agent can fix
        // the work and call dak_plan_step_done again.
        let checkResults: ReadonlyArray<PlanCheckResult> = [];
        const before = yield* readPlan(threadId);
        if (before !== null && (before.status === "approved" || before.status === "executing")) {
          const step = stepOf(before, input.stepId);
          const state =
            step === undefined
              ? null
              : (stepStateOf(before.stepStates, step.id) ?? pendingStepState(step.id));
          if (step !== undefined && state?.status === "running") {
            const cwd = yield* workspaceCwd(before);
            checkResults = yield* runChecks(step, cwd);
            const failed = checkResults.filter((result) => result.status === "failed");
            if (failed.length > 0) {
              return yield* failWith(
                "invalid",
                `Checks failed for ${step.id}: ${failed.map((result) => `${result.spec} — ${result.detail}`).join("; ")}. Fix them and call dak_plan_step_done again.`,
                threadId,
              );
            }
            if (step.scope.length > 0 && cwd !== null && state.baseRef) {
              const changed = yield* changedFilesSince(cwd, state.baseRef);
              const violations = scopeViolations(step.scope, changed);
              if (violations.length > 0) {
                const allowed = yield* hasApprovedDeviationSince(
                  threadId,
                  step.id,
                  state.startedAt,
                );
                if (!allowed) {
                  const shown = violations.slice(0, 20);
                  const more =
                    violations.length > shown.length
                      ? ` and ${violations.length - shown.length} more`
                      : "";
                  return yield* failWith(
                    "invalid",
                    `Changes outside ${step.id}'s scope (${step.scope.join(", ")}): ${shown.join(", ")}${more}. Move or revert them, or request a deviation.`,
                    threadId,
                  );
                }
              }
            }
          }
        }
        return yield* mutate(
          threadId,
          Effect.gen(function* () {
            const plan = yield* requirePlan(threadId);
            yield* requireStatus(plan, ["approved", "executing"], "No step is open for this plan.");
            const step = yield* requireStep(plan, input.stepId);
            const state = stepStateOf(plan.stepStates, step.id) ?? pendingStepState(step.id);
            if (state.status === "done") return;
            if (state.status !== "running") {
              return yield* failWith(
                "state",
                `${step.id} is ${state.status}. Call dak_plan_step_start first.`,
                threadId,
              );
            }
            const at = yield* nowIso;
            yield* writePlan(
              withStepState(
                plan,
                step.id,
                (entry) => ({
                  ...entry,
                  status: "done",
                  evidence: input.evidence,
                  completedAt: at,
                  checkResults,
                }),
                at,
              ),
            );
          }),
        );
      }).pipe(Effect.mapError(toPlanError(threadId)));

    const contextFor: PlanService["Service"]["contextFor"] = (threadId) =>
      Effect.gen(function* () {
        const plan = yield* readPlan(threadId);
        if (plan === null || plan.status === "completed") return "";
        if (plan.status === "drafting") {
          const dismissed = yield* readProposals(threadId, "dismissed");
          return renderPlanningContext({
            rev: plan.rev,
            content: plan.content,
            dismissed: dismissed.map((entry) => proposalSubject(entry.change)),
          });
        }
        const stable = renderPlanIndex({
          version: plan.version,
          hash: plan.versionHash ?? "",
          content: plan.content,
        });
        const step = renderStepBlock({ content: plan.content, states: plan.stepStates });
        const deviations = yield* readPendingDeviations(threadId);
        return deviations.length === 0
          ? `${stable}\n${step}`
          : `${stable}\n${step}\n<plan-deviation-pending>You asked to deviate and the user has not answered. Do not work on the affected step until they do.</plan-deviation-pending>`;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not read the thread plan for a turn", { threadId, cause }).pipe(
            Effect.as(""),
          ),
        ),
      );

    return {
      get,
      getForAgent,
      watch,
      start,
      resolveProposal,
      edit,
      approve,
      revise,
      complete,
      discard,
      controlStep,
      resolveDeviation,
      propose,
      requestDeviation,
      startStep,
      finishStep,
      contextFor,
    };
  }),
);
