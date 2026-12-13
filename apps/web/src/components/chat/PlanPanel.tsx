import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@dak/client-runtime/state/runtime";
import type {
  EnvironmentId,
  Plan,
  PlanContent,
  PlanDeviation,
  PlanProposal,
  PlanSnapshot,
  PlanStep,
  ProjectId,
  ThreadId,
} from "@dak/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  CheckIcon,
  ClipboardListIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SkipForwardIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useState, type KeyboardEvent } from "react";

import { cn } from "../../lib/utils";
import { onTogglePlanEntry } from "../../planModeBus";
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
  approvedPhaseOf,
  describePlanChange,
  planChipLabel,
  planMaxPhase,
  planNeedsAttention,
  planToMarkdown,
  planWarnings,
  PLAN_STATUS_LABEL,
  stepStatusOf,
  STEP_STATUS_LABEL,
  withDecision,
  withGoal,
  withAddedStepCheck,
  withStep,
  withStepCheck,
  withTextAt,
  withoutDecision,
  withoutQuestion,
  withoutRejected,
  withoutStep,
  withoutStepCheck,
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
 * The Plan First entry point, rendered in the composer's action row: a quiet
 * toggle that arms plan-first on a new thread, starts a plan on an existing
 * one, or opens the plan in the right panel once it exists. It takes no
 * vertical space, so the chat view is never covered by the offer to plan.
 */
export function PlanPanelEntryButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly canOperate: boolean;
  readonly draft: PlanDraftEntry | null;
  /** Opens the plan surface in the right panel. */
  readonly onOpenPlan: () => void;
  /** Reports proposals/deviations awaiting the user, for the Plan tab badge. */
  readonly onAttentionCountChange?: ((count: number) => void) | undefined;
}) {
  const configs = useServerConfigs();
  if (configs.get(props.environmentId)?.environment.capabilities.threadPlans !== true) return null;
  if (props.threadId === null) {
    return props.draft !== null && props.canOperate ? (
      <DraftPlanEntryButton draft={props.draft} />
    ) : null;
  }
  return (
    <ThreadPlanEntryButton
      environmentId={props.environmentId}
      threadId={props.threadId}
      canOperate={props.canOperate}
      onOpenPlan={props.onOpenPlan}
      onAttentionCountChange={props.onAttentionCountChange}
    />
  );
}

function PlanEntryToggleButton(props: {
  readonly active: boolean;
  readonly label: string;
  readonly tooltip: string;
  readonly badgeCount?: number;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={props.active ? "secondary" : "ghost"}
            size="sm"
            disabled={props.disabled}
            aria-pressed={props.active || undefined}
            aria-label={props.tooltip}
            data-plan-entry-button="true"
            className="shrink-0"
            onClick={props.onClick}
          />
        }
      >
        <ClipboardListIcon aria-hidden className="size-3.5" />
        <span className="hidden min-[480px]:inline">{props.label}</span>
        {props.badgeCount === undefined || props.badgeCount === 0 ? null : (
          <Badge size="sm" variant="warning">
            {props.badgeCount}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipPopup>{props.tooltip}</TooltipPopup>
    </Tooltip>
  );
}

function DraftPlanEntryButton({ draft }: { readonly draft: PlanDraftEntry }) {
  const toggle = () => draft.onPlanFirstChange(!draft.planFirst);
  const onToggleEvent = useEffectEvent(toggle);
  useEffect(() => onTogglePlanEntry(onToggleEvent), []);
  return (
    <PlanEntryToggleButton
      active={draft.planFirst}
      label="Plan first"
      tooltip={
        draft.planFirst
          ? "Planning first: your first message starts a plan. Click to turn off."
          : "Plan this with the agent first"
      }
      onClick={toggle}
    />
  );
}

function ThreadPlanEntryButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
  readonly onOpenPlan: () => void;
  readonly onAttentionCountChange?: ((count: number) => void) | undefined;
}) {
  const { environmentId, threadId } = props;
  const canOperatePlan = useAtomValue(serverEnvironment.startPlan.permissionAtom(environmentId));
  const canOperate = props.canOperate && canOperatePlan;
  const watch = useEnvironmentQuery(
    serverEnvironment.planWatch({ environmentId, input: { threadId } }),
  );
  const snapshot: PlanSnapshot | null = watch.data ?? null;
  const startPlan = useAtomCommand(serverEnvironment.startPlan, { label: "start plan" });
  const [busy, setBusy] = useState(false);

  const plan = snapshot?.plan ?? null;
  const start = async () => {
    if (busy || !canOperate) return;
    setBusy(true);
    const result = await startPlan({ environmentId, input: { threadId } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: "Could not start a plan",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const toggle = () => {
    if (plan === null) void start();
    else props.onOpenPlan();
  };
  const onToggleEvent = useEffectEvent(toggle);
  useEffect(() => onTogglePlanEntry(onToggleEvent), []);

  const attentionTotal =
    snapshot === null ? null : snapshot.proposals.length + snapshot.deviations.length;
  useEffect(() => {
    if (attentionTotal !== null) props.onAttentionCountChange?.(attentionTotal);
  }, [attentionTotal, props.onAttentionCountChange]);

  // Until the first snapshot arrives there is nothing to offer or open.
  if (snapshot === null) return null;
  if (plan === null) {
    return (
      <PlanEntryToggleButton
        active={false}
        label="Plan first"
        tooltip="Plan this with the agent first"
        disabled={!canOperate || busy}
        onClick={toggle}
      />
    );
  }
  const attentionCount = snapshot.proposals.length + snapshot.deviations.length;
  return (
    <PlanEntryToggleButton
      active={plan.status !== "completed"}
      label="Plan"
      tooltip={planChipLabel(snapshot)}
      badgeCount={attentionCount}
      onClick={() => props.onOpenPlan()}
    />
  );
}

/**
 * The thread's plan as a right-panel surface: what was agreed, what the agent
 * is proposing, and how far execution has got.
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
    />
  );
}

function EnabledPlanPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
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
    // Until the first snapshot arrives there is nothing to offer. In the
    // surface itself, starting is offered here too for anyone who opened the
    // panel from the add-surface menu before using the composer entry point.
    if (snapshot === null) return null;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <ClipboardListIcon aria-hidden className="size-6 text-muted-foreground" />
        <p className="text-sm font-medium">No plan yet</p>
        <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
          Plan this with the agent first: agree on decisions, steps and checks. Nothing changes
          until you approve.
        </p>
        {canOperate ? (
          <Button
            size="sm"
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
        ) : null}
      </div>
    );
  }

  const attention = planNeedsAttention(snapshot);
  const drafting = plan.status === "drafting";
  const blockers = approvalBlockers(plan.content, snapshot?.proposals.length ?? 0);
  const warnings = drafting ? planWarnings(plan.content) : [];
  const maxPhase = planMaxPhase(plan.content);
  const approvedNow = approvedPhaseOf(plan);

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
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Copy plan as Markdown"
                  onClick={() => {
                    void navigator.clipboard.writeText(planToMarkdown(plan)).then(
                      () =>
                        toastManager.add({
                          type: "success",
                          title: "Plan copied",
                          description: "The plan is on your clipboard as Markdown.",
                        }),
                      () => toastManager.add({ type: "error", title: "Could not copy the plan" }),
                    );
                  }}
                />
              }
            >
              <CopyIcon aria-hidden className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup>Copy plan as Markdown</TooltipPopup>
          </Tooltip>
        </div>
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
            {warnings.length === 0 ? null : (
              <ul className="flex w-full min-w-0 flex-col gap-1">
                {warnings.map((warning) => (
                  <li
                    key={warning}
                    className="flex items-start gap-1.5 text-xs leading-relaxed text-warning-foreground/80"
                  >
                    <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    <span>{warning}</span>
                  </li>
                ))}
              </ul>
            )}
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
                {maxPhase > 1 ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || blockers.length > 0}
                    onClick={() =>
                      void run("Could not approve the plan", () =>
                        approvePlan({
                          environmentId,
                          input: { threadId, expectedRev: plan.rev, throughPhase: 1 },
                        }),
                      )
                    }
                  >
                    Approve phase 1 only
                  </Button>
                ) : null}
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
                {approvedNow < maxPhase ? (
                  <Button
                    size="xs"
                    disabled={busy}
                    onClick={() =>
                      void run("Could not approve the phase", () =>
                        approvePlan({
                          environmentId,
                          input: {
                            threadId,
                            expectedRev: plan.rev,
                            throughPhase: approvedNow + 1,
                          },
                        }),
                      )
                    }
                  >
                    <CheckIcon aria-hidden className="size-3.5" />
                    Approve through phase {approvedNow + 1}
                  </Button>
                ) : null}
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
  const stepPhases = Array.from(new Set(content.steps.map((step) => step.phase ?? 1))).toSorted(
    (left, right) => left - right,
  );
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
              <Fragment key={step.id}>
                {stepPhases.length > 1 &&
                content.steps.find((candidate) => (candidate.phase ?? 1) === (step.phase ?? 1)) ===
                  step ? (
                  <li>
                    <SectionLabel>{`Phase ${step.phase ?? 1}`}</SectionLabel>
                  </li>
                ) : null}
                <StepRow
                  key={step.id}
                  step={step}
                  plan={props.plan}
                  controls={executing && props.canOperate}
                  busy={props.busy}
                  onControl={(action) => props.onStepControl(step.id, action)}
                  onRename={
                    onChange && ((title) => onChange(withStep(content, step.id, { title })))
                  }
                  onRemove={onChange && (() => onChange(withoutStep(content, step.id)))}
                  onEditDescription={
                    onChange &&
                    ((description) => onChange(withStep(content, step.id, { description })))
                  }
                  onEditCheck={
                    onChange &&
                    ((index, spec) => onChange(withStepCheck(content, step.id, index, spec)))
                  }
                  onRemoveCheck={
                    onChange && ((index) => onChange(withoutStepCheck(content, step.id, index)))
                  }
                  onAddCheck={onChange && (() => onChange(withAddedStepCheck(content, step.id)))}
                  onEditScope={
                    onChange && ((scope) => onChange(withStep(content, step.id, { scope })))
                  }
                  onToggleDecisionRef={
                    onChange &&
                    ((decisionId) =>
                      onChange(
                        withStep(content, step.id, {
                          decisionRefs: step.decisionRefs.includes(decisionId)
                            ? step.decisionRefs.filter((ref) => ref !== decisionId)
                            : [...step.decisionRefs, decisionId],
                        }),
                      ))
                  }
                  onEditPhase={
                    onChange && ((phase) => onChange(withStep(content, step.id, { phase })))
                  }
                />
              </Fragment>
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
  readonly onEditDescription: ((description: string) => void) | undefined;
  readonly onEditCheck: ((index: number, spec: string) => void) | undefined;
  readonly onRemoveCheck: ((index: number) => void) | undefined;
  readonly onAddCheck: (() => void) | undefined;
  readonly onEditScope: ((scope: ReadonlyArray<string>) => void) | undefined;
  readonly onToggleDecisionRef: ((decisionId: string) => void) | undefined;
  readonly onEditPhase: ((phase: number) => void) | undefined;
}) {
  const status = stepStatusOf(props.plan, props.step.id);
  const finished = status === "done" || status === "skipped";
  const state = props.plan.stepStates.find((entry) => entry.stepId === props.step.id);
  const checkResults = state?.checkResults ?? [];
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
        {props.onEditDescription === undefined ? (
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {props.step.description}
          </p>
        ) : (
          <div className="mt-1 flex text-sm">
            <InlineText
              value={props.step.description}
              label={`${props.step.id} description`}
              multiline
              busy={props.busy}
              className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground"
              onSave={props.onEditDescription}
            />
          </div>
        )}
        {props.step.checks.length === 0 && props.onAddCheck === undefined ? null : (
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {props.step.checks.map((check, index) => (
              <li
                key={`${check.type}:${check.spec}:${index}`}
                className="flex items-start gap-1 text-xs"
              >
                <span className="mt-0.5 shrink-0 font-medium text-muted-foreground">
                  {check.type}
                </span>
                {props.onEditCheck === undefined ? (
                  <span className="min-w-0 flex-1 leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {check.spec}
                  </span>
                ) : (
                  <InlineText
                    value={check.spec}
                    label={`${props.step.id} check ${index + 1}`}
                    busy={props.busy}
                    className="leading-relaxed whitespace-pre-wrap text-muted-foreground"
                    onSave={(spec) => props.onEditCheck?.(index, spec)}
                    onRemove={
                      props.onRemoveCheck === undefined
                        ? undefined
                        : () => props.onRemoveCheck?.(index)
                    }
                  />
                )}
                {check.type === "manual" ? (
                  <span className="shrink-0 text-muted-foreground/70">(reported)</span>
                ) : null}
              </li>
            ))}
            {props.onAddCheck === undefined ? null : (
              <li>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={props.busy}
                  onClick={props.onAddCheck}
                >
                  <PlusIcon aria-hidden className="size-3.5" />
                  Add check
                </Button>
              </li>
            )}
          </ul>
        )}
        {checkResults.length === 0 ? null : (
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {checkResults.map((result, index) => (
              <li
                key={`${result.type}:${result.spec}:${index}`}
                className="flex items-start gap-1.5 text-xs leading-relaxed"
              >
                {result.status === "passed" ? (
                  <CheckIcon
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-success-foreground"
                  />
                ) : result.status === "failed" ? (
                  <XIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                ) : (
                  <TriangleAlertIcon
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                  />
                )}
                <span className="min-w-0 whitespace-pre-wrap">
                  <span className="font-medium">{result.type}</span>: {result.spec}{" "}
                  <span className="text-muted-foreground">— {result.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {state?.evidence ? (
          <p className="mt-1.5 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
            <span className="font-medium text-foreground/80">Evidence:</span> {state.evidence}
          </p>
        ) : null}
        {props.step.scope.length === 0 &&
        props.step.decisionRefs.length === 0 &&
        props.onEditScope === undefined &&
        (props.step.phase ?? 1) <= 1 &&
        props.onEditPhase === undefined ? null : (
          <div className="mt-1 flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
            {(props.step.phase ?? 1) <= 1 && props.onEditPhase === undefined ? null : (
              <div className="flex items-center gap-1">
                <span>Phase</span>
                {props.onEditPhase === undefined ? (
                  <span>{props.step.phase ?? 1}</span>
                ) : (
                  <select
                    aria-label={`Phase for ${props.step.id}`}
                    disabled={props.busy}
                    className="rounded-md border border-border/60 bg-transparent px-1 py-0.5 text-xs"
                    value={props.step.phase ?? 1}
                    onChange={(event) => props.onEditPhase?.(Number(event.target.value))}
                  >
                    {[1, 2, 3, 4].map((phase) => (
                      <option key={phase} value={phase}>
                        {phase}
                      </option>
                    ))}
                    {(props.step.phase ?? 1) > 4 ? (
                      <option value={props.step.phase}>{props.step.phase}</option>
                    ) : null}
                  </select>
                )}
              </div>
            )}
            {props.step.scope.length === 0 && props.onEditScope === undefined ? null : (
              <div className="flex items-start gap-1">
                <span className="shrink-0">Changes only:</span>
                {props.onEditScope === undefined ? (
                  <span className="min-w-0 flex-1">{props.step.scope.join(", ")}</span>
                ) : (
                  <InlineText
                    value={props.step.scope.join(", ")}
                    label={`${props.step.id} scope`}
                    busy={props.busy}
                    className="flex-1"
                    onSave={(text) =>
                      props.onEditScope?.(
                        text
                          .split(",")
                          .map((entry) => entry.trim())
                          .filter((entry) => entry !== ""),
                      )
                    }
                  />
                )}
              </div>
            )}
            {props.step.decisionRefs.length === 0 &&
            props.onToggleDecisionRef === undefined ? null : (
              <div className="flex flex-wrap items-center gap-1">
                <span>Uses</span>
                {props.step.decisionRefs.map((ref) => (
                  <span
                    key={ref}
                    className="inline-flex items-center gap-0.5 rounded-md border border-border/60 px-1.5 py-0.5"
                  >
                    {ref}
                    {props.onToggleDecisionRef === undefined ? null : (
                      <button
                        type="button"
                        aria-label={`Remove ${ref} from ${props.step.id}`}
                        disabled={props.busy}
                        onClick={() => props.onToggleDecisionRef?.(ref)}
                      >
                        <XIcon aria-hidden className="size-3" />
                      </button>
                    )}
                  </span>
                ))}
                {props.onToggleDecisionRef === undefined ? null : (
                  <select
                    aria-label={`Add a decision to ${props.step.id}`}
                    disabled={props.busy}
                    className="rounded-md border border-border/60 bg-transparent px-1 py-0.5 text-xs"
                    value=""
                    onChange={(event) => {
                      if (event.target.value !== "")
                        props.onToggleDecisionRef?.(event.target.value);
                    }}
                  >
                    <option value="">+ decision</option>
                    {props.plan.content.decisions
                      .filter((decision) => !props.step.decisionRefs.includes(decision.id))
                      .map((decision) => (
                        <option key={decision.id} value={decision.id}>
                          {decision.id}
                        </option>
                      ))}
                  </select>
                )}
              </div>
            )}
          </div>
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
