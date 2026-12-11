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
  ChevronDownIcon,
  ClipboardListIcon,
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
 * The thread's plan: what the user and the agent agreed, what the agent is
 * proposing, and how far execution has got. It renders only where the server
 * understands plans. For an existing thread it is the panel; for a thread that
 * does not exist yet it is the switch that makes the first message start a plan.
 */
export function PlanPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly canOperate: boolean;
  readonly draft: PlanDraftEntry | null;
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

  const [open, setOpen] = useState(true);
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

  return (
    <>
      <div
        data-plan-panel="true"
        role="region"
        aria-label="Thread plan"
        className="pointer-events-auto mb-2 flex max-h-[min(30rem,45dvh)] flex-col overflow-y-auto rounded-2xl border border-border/60 bg-card/80 text-card-foreground shadow-sm backdrop-blur-xl"
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left"
        >
          <ClipboardListIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {snapshot === null ? "Plan" : planChipLabel(snapshot)}
          </span>
          <Badge size="sm" variant={attention ? "warning" : drafting ? "info" : "secondary"}>
            {PLAN_STATUS_LABEL[plan.status]}
          </Badge>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open ? "" : "-rotate-90",
            )}
          />
        </button>

        {open ? (
          <div className="flex flex-col gap-3 border-t border-border/50 px-3 py-3">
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

            {canOperate ? (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {drafting ? (
                  <>
                    {blockers.length > 0 ? (
                      <span className="mr-auto text-xs text-muted-foreground">{blockers[0]}</span>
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
    <h3 className="mb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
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
      <p className="text-sm">{described.title}</p>
      {described.details.map((line) => (
        <p key={line} className="mt-0.5 text-xs text-muted-foreground">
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
    <div className="flex flex-col gap-3">
      {content.goal === null ? null : (
        <section>
          <SectionLabel>Goal</SectionLabel>
          <div className="flex text-sm">
            <InlineText
              value={content.goal}
              label="the goal"
              multiline
              busy={props.busy}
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
          <ul className="flex flex-col gap-1.5">
            {content.decisions.map((decision) => (
              <li key={decision.id} className="text-sm">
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
                    onSave={
                      onChange && ((text) => onChange(withDecision(content, decision.id, { text })))
                    }
                    onRemove={onChange && (() => onChange(withoutDecision(content, decision.id)))}
                  />
                </div>
                <p className="ml-1 mt-0.5 text-xs text-muted-foreground">
                  {decision.rationale} ({decision.principles.join(", ")})
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {content.rejected.length === 0 ? null : (
        <section>
          <SectionLabel>Rejected</SectionLabel>
          <ul className="flex flex-col gap-1">
            {content.rejected.map((entry) => (
              <li key={entry.id} className="flex items-start gap-1.5 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1">
                  <span className="line-through">{entry.text}</span> — {entry.reason}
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
          <ul className="flex flex-col gap-1">
            {content.openQuestions.map((question) => (
              <li key={question.id} className="flex items-start gap-1.5 text-sm">
                <span className="min-w-0 flex-1">{question.text}</span>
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
          <ol className="flex flex-col gap-1.5">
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
      <ul className="flex flex-col gap-1">
        {props.items.map((item, index) => (
          <li key={`${index}:${item}`} className="flex text-sm">
            <InlineText
              value={item}
              label={`${props.label.toLowerCase()} ${index + 1}`}
              busy={props.busy}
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
            className={cn(finished ? "text-muted-foreground" : "")}
            onSave={props.onRename}
            onRemove={props.onRemove}
          />
        </div>
        {props.step.checks.map((check) => (
          <p key={`${check.type}:${check.spec}`} className="text-xs text-muted-foreground">
            {check.type}: {check.spec}
          </p>
        ))}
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
