import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput } from "./git.ts";
import {
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,

  [WS_METHODS.goalsCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsPause]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.goalsRetryTask]: AuthOrchestrationOperateScope,

  [WS_METHODS.plansStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansResolveProposal]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansEdit]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansApprove]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansRevise]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansComplete]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansDiscard]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansStepControl]: AuthOrchestrationOperateScope,
  [WS_METHODS.plansResolveDeviation]: AuthOrchestrationOperateScope,

  [WS_METHODS.providerOpenCodeAccountSwitch]: AuthProvidersManageScope,

  [WS_METHODS.mcpConnectorsConnect]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsEnsureLocalGateway]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsDisconnect]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsGoogleSetupSave]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsGoogleSetupClear]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsOauthClientSave]: AuthSettingsWriteScope,
  [WS_METHODS.mcpConnectorsOauthClientClear]: AuthSettingsWriteScope,

  [WS_METHODS.canvasCopyAssets]: AuthFilesystemWriteScope,
  [WS_METHODS.canvasImportImage]: AuthFilesystemWriteScope,
  [WS_METHODS.canvasCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasCreateFolder]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasDuplicate]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasChangePages]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasBindChat]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasLayout]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasEditLayers]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasRestoreFrames]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasChangeComments]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasAddFont]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasRestoreTurn]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasSubmitRender]: AuthOrchestrationOperateScope,
  [WS_METHODS.canvasSetChatSelection]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
