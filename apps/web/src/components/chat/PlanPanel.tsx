import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@dak/client-runtime/state/runtime";
import {
  estimatePlanStableBlockTokens,
  PLAN_STABLE_BLOCK_TOKEN_BUDGET,
  type EnvironmentId,
  type Plan,
  type PlanContent,
  type PlanDeviation,
  type PlanProposal,
  type PlanSnapshot,
  type PlanStep,
  type ProjectId,
  type ThreadId,
} from "@dak/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  CheckIcon,
  ClipboardListIcon,
  PanelRightIcon,
  PencilIcon,
  RotateCcwIcon,
  SkipForwardIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  approvalBlockers,
  describePlanChange,
  planChipLabel,
  planNeedsAttention,
  PLAN_STATUS_LABEL,
  stepStatusOf,
  STEP_STATUS_LABEL,
  withDecision,
  withGoal,
  withStep,
  withTextAt,
  withoutDecision,
  withoutQuestion,
  withoutRejected,
  withoutStep,
  withoutTextAt,
} from "./PlanPanel.logic";

type PlanRun = <A>(
  title: string,
  effect: () => Promise<AtomCommandResult<A, unknown>>,
) => Promise<void>;

/** A thread its first message has not created yet. */
export interface PlanDraftEntry {
  readonly projectId: ProjectId;
  readonly planFirst: boolean;
  readonly onPlanFirstChange: (planFirst: boolean) => void;
}

/**
 * The thread's plan at the composer: for a thread that does not exist yet, the
 * switch that makes the first message start a plan; for an existing thread, a
 * one-line chip. The plan itself reads in the right panel (`PlanPanelSurface`),
 * beside the chat, so it never covers the conversation it is about.
 */
export function PlanPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly canOperate: boolean;
  readonly draft: PlanDraftEntry | null;
  /** Opens the plan surface in the right panel. Absent, the chip is display only. */
  readonly onOpenPlan?: (() => void) | undefined;
}) {
  const configs = useServerConfigs();
  if (configs.get(props.environmentId)?.environment.capabilities.threadPlans !== true) return null;
  if (props.threadId === null) {
    return props.draft !== null && props.canOperate ? (
      <DraftPlanEntryCard draft={props.draft} />
    ) : null;
  }
  return (
    <EnabledPlanPanel
      environmentId={props.environmentId}
      threadId={props.threadId}
      canOperate={props.canOperate}
      variant="composer"
      onOpenPlan={props.onOpenPlan}
    />
  );
}

/**
 * The thread's plan as a right-panel surface: what was agreed, what the agent
 * is proposing, the context budget, and how far execution has got.
 */
export function PlanPanelSurface(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
}) {
  const configs = useServerConfigs();
  if (configs.get(props.environmentId)?.environment.capabilities.threadPlans !== true) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Plan first is not available on this server.
      </div>
    );
  }
  return (
    <EnabledPlanPanel
      environmentId={props.environmentId}
      threadId={props.threadId}
      canOperate={props.canOperate}
      variant="surface"
    />
  );
}

/** The call to action: a bordered card, so planning is offered where the user is about to type. */
function PlanEntryCard(props: {
  readonly state: "idle" | "armed";
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-plan-panel="start"
      data-state={props.state}
      className={cn(
        "pointer-events-auto mb-2 flex items-center gap-3 rounded-2xl border px-3 py-2 shadow-sm",
        props.state === "armed"
          ? "border-primary/50 bg-primary/10"
          : "border-primary/25 bg-primary/5",
      )}
    >
      <ClipboardListIcon aria-hidden className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{props.title}</p>
        <p className="text-xs text-muted-foreground">{props.description}</p>
      </div>
      {props.children}
    </div>
  );
}

function DraftPlanEntryCard({ draft }: { readonly draft: PlanDraftEntry }) {
  return draft.planFirst ? (
    <PlanEntryCard
      state="armed"
      title="Planning first"
      description="Your first message starts a plan with the agent. It proposes, you decide what goes in, and nothing changes until you approve."
    >
      <Button
        size="xs"
        variant="ghost-muted"
        aria-pressed
        onClick={() => draft.onPlanFirstChange(false)}
      >
        <XIcon aria-hidden className="size-3.5" />
        Turn off
      </Button>
    </PlanEntryCard>
  ) : (
    <PlanEntryCard
      state="idle"
      title="Plan this with the agent first"
      description="Agree on decisions, steps and checks before it touches any code."
    >
      <Button size="xs" aria-pressed={false} onClick={() => draft.onPlanFirstChange(true)}>
        <ClipboardListIcon aria-hidden className="size-3.5" />
        Plan first
      </Button>
    </PlanEntryCard>
  );
}

function EnabledPlanPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
  readonly variant: "composer" | "surface";
  readonly onOpenPlan?: (() => void) | undefined;
}) {
  const { environmentId, threadId } = props;
  const canOperatePlan = useAtomValue(serverEnvironment.startPlan.permissionAtom(environmentId));
  const canOperate = props.canOperate && canOperatePlan;

  const watch = useEnvironmentQuery(
    serverEnvironment.planWatch({ environmentId, input: { threadId } }),
  );
  const snapshot: PlanSnapshot | null = watch.data ?? null;

  const startPlan = useAtomCommand(serverEnvironment.startPlan, { label: "start plan" });
  const resolveProposal = useAtomCommand(serverEnvironment.resolvePlanProposal, {
    label: "resolve plan proposal",
  });
  const editPlan = useAtomCommand(serverEnvironment.editPlan, { label: "edit plan" });
  const approvePlan = useAtomCommand(serverEnvironment.approvePlan, { label: "approve plan" });
  const revisePlan = useAtomCommand(serverEnvironment.revisePlan, { label: "revise plan" });
  const completePlan = useAtomCommand(serverEnvironment.completePlan, { label: "complete plan" });
  const discardPlan = useAtomCommand(serverEnvironment.discardPlan, { label: "discard plan" });
  const controlStep = useAtomCommand(serverEnvironment.controlPlanStep, {
    label: "control plan step",
  });
  const resolveDeviation = useAtomCommand(serverEnvironment.resolvePlanDeviation, {
    label: "resolve plan deviation",
  });

  const [busy, setBusy] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  // One flag for the whole panel, so two controls never race each other. The
  // plan's own stream pushes the result of every change, so nothing is read
  // back here.
  const run: PlanRun = async (title, effect) => {
    if (busy) return;
    setBusy(true);
    const result = await effect();
    setBusy(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title,
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const plan = snapshot?.plan ?? null;

  if (plan === null) {
    // Until the first snapshot arrives there is nothing to offer.
    if (snapshot === null || !canOperate) return null;
    return (
      <PlanEntryCard
        state="idle"
        title="Plan this with the agent first"
        description="Agree on decisions, steps and checks. Nothing changes until you approve."
      >
        <Button
          size="xs"
          disabled={busy}
          onClick={() =>
            void run("Could not start a plan", () =>
              startPlan({ environmentId, input: { threadId } }),
            )
          }
        >
          <ClipboardListIcon aria-hidden className="size-3.5" />
          Plan first
        </Button>
      </PlanEntryCard>
    );
  }

  const attention = planNeedsAttention(snapshot);
  const drafting = plan.status === "drafting";
  const blockers = approvalBlockers(plan.content, snapshot?.proposals.length ?? 0);
  const stableTokens = estimatePlanStableBlockTokens(plan.content);
  const overBudget = stableTokens > PLAN_STABLE_BLOCK_TOKEN_BUDGET;

  if (props.variant === "composer") {
    // One line at the composer: the plan reads in the right panel, so the
    // conversation stays visible while the plan exists.
    return (
      <div
        data-plan-panel="chip"
        className="pointer-events-auto mb-2 flex items-center gap-2 rounded-xl border border-border/60 bg-card/80 px-3 py-1.5 text-card-foreground shadow-sm backdrop-blur-xl"
      >
        <ClipboardListIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm">
          {snapshot === null ? "Plan" : planChipLabel(snapshot)}
        </span>
        {overBudget ? (
          <Badge size="sm" variant="warning">
            Over context budget
          </Badge>
        ) : null}
        <Badge size="sm" variant={attention ? "warning" : drafting ? "info" : "secondary"}>
          {PLAN_STATUS_LABEL[plan.status]}
        </Badge>
        {props.onOpenPlan === undefined ? null : (
          <Button size="xs" variant="ghost-muted" onClick={props.onOpenPlan}>
            <PanelRightIcon aria-hidden className="size-3.5" />
            Open plan
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        data-plan-panel="true"
        role="region"
        aria-label="Thread plan"
        className="flex h-full min-h-0 flex-col bg-card text-card-foreground"
      >
        <div className="flex items-center gap-2 px-4 py-3">
          <ClipboardListIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {snapshot === null ? "Plan" : planChipLabel(snapshot)}
          </span>
          <Badge size="sm" variant={attention ? "warning" : drafting ? "info" : "secondary"}>
            {PLAN_STATUS_LABEL[plan.status]}
          </Badge>
        </div>
        <PlanBudgetMeter content={plan.content} />
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <div className="flex flex-col gap-4">
            {(snapshot?.deviations ?? []).map((deviation) => (
              <DeviationCard
                key={deviation.id}
                deviation={deviation}
                canOperate={canOperate}
                busy={busy}
                onResolve={(resolution) =>
                  void run("Could not answer the deviation request", () =>
                    resolveDeviation({
                      environmentId,
                      input: { threadId, deviationId: deviation.id, resolution },
                    }),
                  )
                }
                onRevise={() =>
                  void run("Could not reopen the plan", () =>
                    revisePlan({ environmentId, input: { threadId } }),
                  )
                }
              />
            ))}
            {(snapshot?.proposals ?? []).map((proposal) => (
              <ProposalCard
                key={proposal.id}
                proposal={proposal}
                canOperate={canOperate}
                busy={busy}
                onResolve={(resolution) =>
                  void run("Could not update the proposal", () =>
                    resolveProposal({
                      environmentId,
                      input: { threadId, proposalId: proposal.id, resolution },
                    }),
                  )
                }
              />
            ))}

            <PlanBody
              plan={plan}
              canOperate={canOperate}
              busy={busy}
              onChange={
                drafting && canOperate
                  ? (next) => {
                      if (next === plan.content) return;
                      void run("Could not save the change", () =>
                        editPlan({
                          environmentId,
                          input: { threadId, expectedRev: plan.rev, content: next },
                        }),
                      );
                    }
                  : undefined
              }
              onStepControl={(stepId, action) =>
                void run("Could not change the step", () =>
                  controlStep({ environmentId, input: { threadId, stepId, action } }),
                )
              }
            />
          </div>
        </div>

        {canOperate ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-4 py-3">
            {drafting && blockers.length > 0 ? (
              <ul className="mr-auto flex min-w-0 flex-col gap-1">
                {blockers.map((blocker) => (
                  <li
                    key={blocker}
                    className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground"
                  >
                    <TriangleAlertIcon
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                    />
                    <span>{blocker}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {drafting ? (
              <>
                <Button
                  size="xs"
                  disabled={busy || blockers.length > 0}
                  onClick={() =>
                    void run("Could not approve the plan", () =>
                      approvePlan({
                        environmentId,
                        input: { threadId, expectedRev: plan.rev },
                      }),
                    )
                  }
                >
                  <CheckIcon aria-hidden className="size-3.5" />
                  Approve and execute
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run("Could not reopen the plan", () =>
                      revisePlan({ environmentId, input: { threadId } }),
                    )
                  }
                >
                  <RotateCcwIcon aria-hidden className="size-3.5" />
                  Revise
                </Button>
                {plan.status !== "completed" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run("Could not close the plan", () =>
                        completePlan({ environmentId, input: { threadId } }),
                      )
                    }
                  >
                    Mark complete
                  </Button>
                ) : null}
              </>
            )}
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setDiscardOpen(true)}
            >
              Discard
            </Button>
          </div>
        ) : null}
      </div>

      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this plan?</AlertDialogTitle>
            <AlertDialogDescription>
              The plan, its versions, and any pending proposals are deleted, and the agent stops
              following it. Work already done in the thread stays where it is.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              Keep it
            </AlertDialogClose>
            <Button
              size="sm"
              variant="destructive"
              disabled={!canOperate || busy}
              onClick={() => {
                setDiscardOpen(false);
                void run("Could not discard the plan", () =>
                  discardPlan({ environmentId, input: { threadId } }),
                );
              }}
            >
              Discard plan
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** What the approved plan will spend on every turn, against the same cap approval enforces. */
function PlanBudgetMeter({ content }: { readonly content: PlanContent }) {
  const tokens = estimatePlanStableBlockTokens(content);
  const over = tokens > PLAN_STABLE_BLOCK_TOKEN_BUDGET;
  const percent = Math.min(100, Math.round((tokens / PLAN_STABLE_BLOCK_TOKEN_BUDGET) * 100));
  return (
    <div className="border-b border-border/60 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium">Context budget</span>
        <span
          className={cn(
            "text-xs tabular-nums",
            over ? "font-medium text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {tokens.toLocaleString()} / {PLAN_STABLE_BLOCK_TOKEN_BUDGET.toLocaleString()} tokens every
          turn
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Plan context budget"
        aria-valuemin={0}
        aria-valuemax={PLAN_STABLE_BLOCK_TOKEN_BUDGET}
        aria-valuenow={tokens}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("h-full rounded-full", over ? "bg-warning" : "bg-primary")}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {over
          ? "Over budget: approval stays blocked until the always-sent part fits. Shorten hard decisions, constraints, or the goal — step detail does not count."
          : "The goal, constraints, hard decisions, rejected list and step titles ride on every turn. Step descriptions and checks do not count against this."}
      </p>
    </div>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  return (
    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  );
}

function ProposalCard(props: {
  readonly proposal: PlanProposal;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly onResolve: (resolution: "accept" | "dismiss") => void;
}) {
  const described = describePlanChange(props.proposal.change);
  return (
    <div
      data-plan-proposal={props.proposal.id}
      className="rounded-xl border border-info/30 bg-info/5 p-2.5"
    >
      <div className="mb-1 flex items-center gap-2">
        <Badge size="sm" variant="info">
          {described.kind}
        </Badge>
        <span className="text-xs text-muted-foreground">Proposed by the agent</span>
      </div>
      <p className="text-sm leading-relaxed whitespace-pre-wrap">{described.title}</p>
      {described.details.map((line) => (
        <p
          key={line}
          className="mt-1 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground"
        >
          {line}
        </p>
      ))}
      {props.canOperate ? (
        <div className="mt-2 flex justify-end gap-1.5">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={props.busy}
            onClick={() => props.onResolve("dismiss")}
          >
            <XIcon aria-hidden className="size-3.5" />
            Dismiss
          </Button>
          <Button size="xs" disabled={props.busy} onClick={() => props.onResolve("accept")}>
            <CheckIcon aria-hidden className="size-3.5" />
            Accept
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function DeviationCard(props: {
  readonly deviation: PlanDeviation;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly onResolve: (resolution: "approve" | "reject") => void;
  readonly onRevise: () => void;
}) {
  const { deviation } = props;
  return (
    <div
      data-plan-deviation={deviation.id}
      className="rounded-xl border border-warning/40 bg-warning/5 p-2.5"
    >
      <div className="mb-1 flex items-center gap-2">
        <TriangleAlertIcon aria-hidden className="size-3.5 text-warning-foreground" />
        <span className="text-xs font-medium">
          The agent wants to depart from the plan
          {deviation.stepId === null ? "" : ` at ${deviation.stepId}`}
        </span>
      </div>
      <p className="text-sm">{deviation.summary}</p>
      <p className="mt-1 text-xs text-muted-foreground">Instead: {deviation.proposedChange}</p>
      {deviation.affectsDecisionIds.length > 0 ? (
        <p className="mt-0.5 text-xs text-muted-foreground">
          Affects {deviation.affectsDecisionIds.join(", ")}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-muted-foreground">
        Approve once lets the agent do this a single time. Revise the plan to change what it
        follows; approving the new version answers this request.
      </p>
      {props.canOperate ? (
        <div className="mt-2 flex flex-wrap justify-end gap-1.5">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={props.busy}
            onClick={() => props.onResolve("reject")}
          >
            Reject
          </Button>
          <Button size="xs" variant="outline" disabled={props.busy} onClick={props.onRevise}>
            Revise plan
          </Button>
          <Button size="xs" disabled={props.busy} onClick={() => props.onResolve("approve")}>
            Approve once
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Text the user can change in place while the plan is a draft. Without
 * `onSave` it is plain text, which is how an approved plan reads.
 */
function InlineText(props: {
  readonly value: string;
  readonly multiline?: boolean;
  readonly busy: boolean;
  readonly label: string;
  readonly className?: string;
  readonly onSave?: ((text: string) => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.value);

  if (editing && props.onSave !== undefined) {
    const save = () => {
      props.onSave?.(draft);
      setEditing(false);
    };
    const cancel = () => {
      setDraft(props.value);
      setEditing(false);
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
      else if (event.key === "Enter" && (!props.multiline || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        save();
      }
    };
    return (
      <div className="flex w-full flex-col gap-1">
        {props.multiline ? (
          <Textarea
            autoFocus
            aria-label={props.label}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={keys}
          />
        ) : (
          <Input
            autoFocus
            aria-label={props.label}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={keys}
          />
        )}
        <div className="flex justify-end gap-1.5">
          <Button size="xs" variant="ghost-muted" onClick={cancel}>
            Cancel
          </Button>
          <Button size="xs" disabled={props.busy || draft.trim() === ""} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex min-w-0 flex-1 items-start gap-1.5">
      <span className={cn("min-w-0 flex-1", props.className)}>{props.value}</span>
      {props.onSave === undefined ? null : (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={props.busy}
          aria-label={`Edit ${props.label}`}
          onClick={() => {
            setDraft(props.value);
            setEditing(true);
          }}
        >
          <PencilIcon aria-hidden className="size-3.5" />
        </Button>
      )}
      {props.onRemove === undefined ? null : (
        <Button
          size="xs"
          variant="ghost-destructive"
          disabled={props.busy}
          aria-label={`Remove ${props.label}`}
          onClick={props.onRemove}
        >
          <XIcon aria-hidden className="size-3.5" />
        </Button>
      )}
    </div>
  );
}

function PlanBody(props: {
  readonly plan: Plan;
  readonly canOperate: boolean;
  readonly busy: boolean;
  /** Present only while the plan is a draft the user may edit. */
  readonly onChange: ((next: PlanContent) => void) | undefined;
  readonly onStepControl: (stepId: string, action: "skip" | "reset") => void;
}) {
  const { content } = props.plan;
  const { onChange } = props;
  const executing = props.plan.status === "executing" || props.plan.status === "approved";
  const empty =
    content.goal === null &&
    content.decisions.length === 0 &&
    content.steps.length === 0 &&
    content.constraints.length === 0;
  if (empty) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing here yet. Talk through the approach with the agent. When you settle on something it
        will propose it, and you decide what goes in.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {content.goal === null ? null : (
        <section>
          <SectionLabel>Goal</SectionLabel>
          <div className="flex text-sm">
            <InlineText
              value={content.goal}
              label="the goal"
              multiline
              busy={props.busy}
              className="text-base leading-relaxed font-medium whitespace-pre-wrap"
              onSave={onChange && ((text) => onChange(withGoal(content, text)))}
            />
          </div>
        </section>
      )}
      <TextList
        label="Constraints"
        items={content.constraints}
        busy={props.busy}
        onSave={
          onChange && ((index, text) => onChange(withTextAt(content, "constraints", index, text)))
        }
        onRemove={onChange && ((index) => onChange(withoutTextAt(content, "constraints", index)))}
      />
      <TextList
        label="Not doing"
        items={content.nonGoals}
        busy={props.busy}
        onSave={
          onChange && ((index, text) => onChange(withTextAt(content, "nonGoals", index, text)))
        }
        onRemove={onChange && ((index) => onChange(withoutTextAt(content, "nonGoals", index)))}
      />
      {content.decisions.length === 0 ? null : (
        <section>
          <SectionLabel>Decisions</SectionLabel>
          <ul className="flex flex-col gap-3">
            {content.decisions.map((decision) => (
              <li
                key={decision.id}
                className="rounded-xl border border-border/60 bg-background/60 p-3 text-sm"
              >
                <div className="flex items-start gap-1.5">
                  {onChange === undefined ? (
                    <Badge size="sm" variant={decision.strength === "hard" ? "default" : "outline"}>
                      {decision.id}
                    </Badge>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            disabled={props.busy}
                            onClick={() =>
                              onChange(
                                withDecision(content, decision.id, {
                                  strength: decision.strength === "hard" ? "soft" : "hard",
                                }),
                              )
                            }
                          >
                            <Badge
                              size="sm"
                              variant={decision.strength === "hard" ? "default" : "outline"}
                            >
                              {decision.id} · {decision.strength === "hard" ? "exact" : "preferred"}
                            </Badge>
                          </button>
                        }
                      />
                      <TooltipPopup side="top">
                        {decision.strength === "hard"
                          ? "Followed exactly. Click to make it a preference."
                          : "A preference. Click to make it followed exactly."}
                      </TooltipPopup>
                    </Tooltip>
                  )}
                  <InlineText
                    value={decision.text}
                    label={`${decision.id}`}
                    busy={props.busy}
                    className="font-medium leading-relaxed whitespace-pre-wrap"
                    onSave={
                      onChange && ((text) => onChange(withDecision(content, decision.id, { text })))
                    }
                    onRemove={onChange && (() => onChange(withoutDecision(content, decision.id)))}
                  />
                </div>
                <div className="mt-2 flex flex-col gap-2 pl-1">
                  <div className="flex items-start gap-1.5">
                    <span className="shrink-0 text-sm text-muted-foreground">Why:</span>
                    <InlineText
                      value={decision.rationale}
                      label={`${decision.id} rationale`}
                      multiline
                      busy={props.busy}
                      className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap"
                      onSave={
                        onChange &&
                        ((text) =>
                          onChange(withDecision(content, decision.id, { rationale: text })))
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-xs text-muted-foreground">Principles</span>
                    {decision.principles.map((principle, index) => (
                      <Badge key={`${principle}:${index}`} size="sm" variant="outline">
                        {principle}
                      </Badge>
                    ))}
                  </div>
                  {decision.alternativesConsidered.length === 0 ? null : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      <span className="font-medium">Instead of:</span>{" "}
                      {decision.alternativesConsidered.join("; ")}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {content.rejected.length === 0 ? null : (
        <section>
          <SectionLabel>Rejected</SectionLabel>
          <ul className="flex flex-col gap-2.5">
            {content.rejected.map((entry) => (
              <li key={entry.id} className="flex items-start gap-1.5 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1">
                  <span className="block leading-relaxed line-through decoration-muted-foreground/50">
                    {entry.text}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed">{entry.reason}</span>
                </span>
                {onChange === undefined ? null : (
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={props.busy}
                    aria-label={`Remove ${entry.id}`}
                    onClick={() => onChange(withoutRejected(content, entry.id))}
                  >
                    <XIcon aria-hidden className="size-3.5" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {content.openQuestions.length === 0 ? null : (
        <section>
          <SectionLabel>Open questions</SectionLabel>
          <ul className="flex flex-col gap-2">
            {content.openQuestions.map((question) => (
              <li key={question.id} className="flex items-start gap-1.5 text-sm">
                <span className="min-w-0 flex-1 leading-relaxed">{question.text}</span>
                {onChange === undefined ? null : (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={props.busy}
                    aria-label={`Mark ${question.id} answered`}
                    onClick={() => onChange(withoutQuestion(content, question.id))}
                  >
                    <CheckIcon aria-hidden className="size-3.5" />
                    Answered
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {content.steps.length === 0 ? null : (
        <section>
          <SectionLabel>Steps</SectionLabel>
          <ol className="flex flex-col gap-3">
            {content.steps.map((step) => (
              <StepRow
                key={step.id}
                step={step}
                plan={props.plan}
                controls={executing && props.canOperate}
                busy={props.busy}
                onControl={(action) => props.onStepControl(step.id, action)}
                onRename={onChange && ((title) => onChange(withStep(content, step.id, { title })))}
                onRemove={onChange && (() => onChange(withoutStep(content, step.id)))}
              />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function TextList(props: {
  readonly label: string;
  readonly items: ReadonlyArray<string>;
  readonly busy: boolean;
  readonly onSave: ((index: number, text: string) => void) | undefined;
  readonly onRemove: ((index: number) => void) | undefined;
}) {
  if (props.items.length === 0) return null;
  const { onSave, onRemove } = props;
  return (
    <section>
      <SectionLabel>{props.label}</SectionLabel>
      <ul className="flex flex-col gap-2">
        {props.items.map((item, index) => (
          <li key={`${index}:${item}`} className="flex text-sm">
            <InlineText
              value={item}
              label={`${props.label.toLowerCase()} ${index + 1}`}
              busy={props.busy}
              className="leading-relaxed whitespace-pre-wrap"
              onSave={onSave && ((text) => onSave(index, text))}
              onRemove={onRemove && (() => onRemove(index))}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function StepRow(props: {
  readonly step: PlanStep;
  readonly plan: Plan;
  readonly controls: boolean;
  readonly busy: boolean;
  readonly onControl: (action: "skip" | "reset") => void;
  readonly onRename: ((title: string) => void) | undefined;
  readonly onRemove: (() => void) | undefined;
}) {
  const status = stepStatusOf(props.plan, props.step.id);
  const finished = status === "done" || status === "skipped";
  return (
    <li
      className="flex items-start gap-2 text-sm"
      data-plan-step={props.step.id}
      data-status={status}
    >
      <Badge
        size="sm"
        variant={
          status === "done"
            ? "success"
            : status === "running"
              ? "info"
              : status === "skipped"
                ? "warning"
                : "outline"
        }
      >
        {STEP_STATUS_LABEL[status]}
      </Badge>
      <div className="min-w-0 flex-1">
        <div className="flex">
          <InlineText
            value={props.step.title}
            label={props.step.id}
            busy={props.busy}
            className={cn("font-medium leading-relaxed", finished ? "text-muted-foreground" : "")}
            onSave={props.onRename}
            onRemove={props.onRemove}
          />
        </div>
        <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {props.step.description}
        </p>
        {props.step.checks.length === 0 ? null : (
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {props.step.checks.map((check) => (
              <li
                key={`${check.type}:${check.spec}`}
                className="text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground"
              >
                <span className="font-medium">{check.type}</span>: {check.spec}
              </li>
            ))}
          </ul>
        )}
        {props.step.scope.length === 0 && props.step.decisionRefs.length === 0 ? null : (
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {props.step.scope.length > 0 ? `Changes only: ${props.step.scope.join(", ")}` : null}
            {props.step.scope.length > 0 && props.step.decisionRefs.length > 0 ? " · " : null}
            {props.step.decisionRefs.length > 0
              ? `Uses ${props.step.decisionRefs.join(", ")}`
              : null}
          </p>
        )}
      </div>
      {props.controls ? (
        status === "pending" || status === "running" ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={props.busy}
            aria-label={`Skip ${props.step.id}`}
            onClick={() => props.onControl("skip")}
          >
            <SkipForwardIcon aria-hidden className="size-3.5" />
            Skip
          </Button>
        ) : (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={props.busy}
            aria-label={`Run ${props.step.id} again`}
            onClick={() => props.onControl("reset")}
          >
            <RotateCcwIcon aria-hidden className="size-3.5" />
            Redo
          </Button>
        )
      ) : null}
    </li>
  );
}
