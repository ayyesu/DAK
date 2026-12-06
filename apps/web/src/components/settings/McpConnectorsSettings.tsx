import { useAuth } from "@clerk/react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type McpConnector,
  type McpConnectorPreset,
} from "@dak/contracts";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useCallback, useEffect, useRef, useState } from "react";

import { hasClerkIdentityConfig, resolveAccountApiUrl } from "~/cloud/publicConfig";
import { useDakConnectAuthPrompt } from "../clerk/useDakConnectAuthPrompt";

import { requestConfirmDialog } from "~/confirmDialog";
import { useEnvironmentQuery } from "~/state/query";
import { mcpConnectorEnvironment } from "~/state/mcpConnectors";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import {
  CONNECTOR_POLL_INTERVAL_MS,
  checkCustomUrl,
  connectFailureMessage,
  connectorDisplayUrl,
  connectorStatusPresentation,
  describeConnectorProviders,
  groupPresets,
  planAccountMcpApply,
  shouldPollConnectors,
} from "./McpConnectorsSettings.logic";
import { McpConnectorLogo } from "./McpConnectorLogo";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const CUSTOM_TARGET = "custom";

export function McpConnectorsSettings() {
  const { environment: selected } = useSettingsScope();
  const connected = selected?.connection.phase === "connected" && selected.serverConfig !== null;
  const environmentId = connected ? selected.environmentId : null;

  return (
    <SettingsSection id="connectors" title="Connectors">
      {environmentId === null ? (
        <SettingsRow
          title="No environment connected"
          description="Connect to an environment to manage the MCP servers its agents can use."
        />
      ) : (
        <McpConnectorsControls key={environmentId} environmentId={environmentId} />
      )}
    </SettingsSection>
  );
}

function McpConnectorsControls({ environmentId }: { environmentId: EnvironmentId }) {
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const query = useEnvironmentQuery(mcpConnectorEnvironment.list({ environmentId, input: {} }));
  const connect = useAtomCommand(mcpConnectorEnvironment.connect, { reportFailure: false });
  const disconnect = useAtomCommand(mcpConnectorEnvironment.disconnect, { reportFailure: false });
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ target: string; message: string } | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [customName, setCustomName] = useState("");
  const [showNeedsSignIn, setShowNeedsSignIn] = useState(false);

  const { data, refresh, dataUpdatedAt } = query;
  const polling = shouldPollConnectors(data);
  // The server answers fast and finishes slow health checks in the background,
  // so read again until it says the pass is over.
  useEffect(() => {
    if (!polling) return;
    const timer = setTimeout(refresh, CONNECTOR_POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [polling, refresh, dataUpdatedAt]);

  const busy = pending !== null;
  const disabled = !canConfigure || busy;
  const connectors = data?.connectors ?? [];
  const groups = groupPresets(data?.presets ?? [], connectors);
  const atLimit = data !== null && data.remaining === 0;
  const urlCheck = checkCustomUrl(customUrl);

  const runConnect = async (
    target: string,
    input: { presetId?: string; url?: string; name?: string },
    label: string,
  ): Promise<boolean> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    setPending(target);
    setNotice(null);
    try {
      const result = await connect({ environmentId, input });
      if (result._tag === "Failure") {
        setNotice({ target, message: connectFailureMessage(squashAtomCommandFailure(result)) });
        return false;
      }
      const { status } = result.value.connector;
      if (status === "connected") {
        toastManager.add({ type: "success", title: `${label} is connected` });
      } else {
        toastManager.add({
          type: "warning",
          title: `${label} is still ${status === "unreachable" ? "unreachable" : "signed out"}`,
        });
      }
      refresh();
      return true;
    } finally {
      setPending(null);
    }
  };

  const handleRemove = async (connector: McpConnector) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return;
    const confirmation = requestConfirmDialog(
      `Remove ${connector.name}?\nNew agent sessions will stop receiving its tools. You can add it again later.`,
      { variant: "destructive" },
    );
    if (confirmation && !(await confirmation)) return;
    const target = `remove:${connector.connectorId}`;
    setPending(target);
    setNotice(null);
    try {
      const result = await disconnect({
        environmentId,
        input: { connectorId: connector.connectorId },
      });
      if (result._tag === "Failure") {
        setNotice({ target, message: connectFailureMessage(squashAtomCommandFailure(result)) });
        return;
      }
      toastManager.add({ type: "success", title: `Removed ${connector.name}` });
      refresh();
    } finally {
      setPending(null);
    }
  };

  const handleCustomSubmit = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (urlCheck.kind !== "valid" || disabled || atLimit) return;
    const name = customName.trim();
    const connected = await runConnect(
      CUSTOM_TARGET,
      { url: urlCheck.url, ...(name.length > 0 ? { name } : {}) },
      name.length > 0 ? name : connectorDisplayUrl(urlCheck.url),
    );
    if (connected) {
      setCustomUrl("");
      setCustomName("");
    }
  };

  if (data === null && query.error !== null) {
    return (
      <SettingsRow
        title="Could not load connectors"
        description={query.error}
        control={
          <Button size="xs" variant="outline" onClick={refresh}>
            Try again
          </Button>
        }
      />
    );
  }
  if (data === null) {
    return <SettingsRow title="Loading connectors…" />;
  }

  const noticeFor = (target: string) =>
    notice?.target === target ? (
      <p role="alert" className="mt-1.5 text-xs text-destructive-foreground">
        {notice.message}
      </p>
    ) : null;

  const accountApiUrl = resolveAccountApiUrl();

  return (
    <>
      <SettingsRow
        title="MCP servers for agents"
        description={`${describeConnectorProviders()} sessions get the tools of every server below. Changes apply to new sessions. Requests go through this environment, so a server never sees your agent session's credentials.`}
        control={
          data.checking ? (
            <span className="text-xs text-muted-foreground" role="status">
              Checking status…
            </span>
          ) : null
        }
      />

      {hasClerkIdentityConfig() && accountApiUrl !== null ? (
        <AccountMcpControls
          accountApiUrl={accountApiUrl}
          connectors={connectors}
          presets={data.presets}
          disabled={disabled}
          atLimit={atLimit}
          onApplyPreset={(preset) =>
            runConnect(`preset:${preset.presetId}`, { presetId: preset.presetId }, preset.name)
          }
        />
      ) : null}

      {connectors.length === 0 ? (
        <SettingsRow
          title="No servers connected yet"
          description="Pick one below, or paste the URL of any remote MCP server."
        />
      ) : (
        connectors.map((connector) => {
          const presentation = connectorStatusPresentation(connector.status);
          return (
            <SettingsRow
              key={connector.connectorId}
              title={
                <span className="inline-flex items-center gap-2.5">
                  <McpConnectorLogo
                    presetId={connector.presetId}
                    url={connector.url}
                    name={connector.name}
                  />
                  <span>{connector.name}</span>
                </span>
              }
              description={
                <>
                  <span className="font-mono">{connectorDisplayUrl(connector.url)}</span>
                  {presentation.hint === null ? null : (
                    <span className="block">{presentation.hint}</span>
                  )}
                </>
              }
              control={
                <div className="flex items-center gap-2">
                  <Badge variant={presentation.variant}>{presentation.label}</Badge>
                  {connector.status === "connected" ? null : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={disabled}
                      onClick={() =>
                        void runConnect(
                          `retry:${connector.connectorId}`,
                          { url: connector.url },
                          connector.name,
                        )
                      }
                    >
                      {pending === `retry:${connector.connectorId}` ? "Checking…" : "Retry"}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={disabled}
                    aria-label={`Remove ${connector.name}`}
                    onClick={() => void handleRemove(connector)}
                  >
                    Remove
                  </Button>
                </div>
              }
            >
              {noticeFor(`retry:${connector.connectorId}`) ??
                noticeFor(`remove:${connector.connectorId}`)}
            </SettingsRow>
          );
        })
      )}

      {groups.available.map((preset) => (
        <SettingsRow
          key={preset.presetId}
          title={
            <span className="inline-flex items-center gap-2.5">
              <McpConnectorLogo presetId={preset.presetId} url={preset.url} name={preset.name} />
              <span>{preset.name}</span>
            </span>
          }
          description={<span className="font-mono">{connectorDisplayUrl(preset.url)}</span>}
          control={
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || atLimit}
              onClick={() =>
                void runConnect(
                  `preset:${preset.presetId}`,
                  { presetId: preset.presetId },
                  preset.name,
                )
              }
            >
              {pending === `preset:${preset.presetId}` ? "Connecting…" : "Connect"}
            </Button>
          }
        >
          {noticeFor(`preset:${preset.presetId}`)}
        </SettingsRow>
      ))}

      <SettingsRow
        title="Custom server"
        description={
          atLimit
            ? "This environment has reached its connector limit. Remove one to add another."
            : "Paste the URL of a remote MCP server that speaks streamable HTTP."
        }
      >
        <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={handleCustomSubmit}>
          <Input
            aria-label="Server URL"
            aria-invalid={urlCheck.kind === "invalid"}
            placeholder="https://mcp.example.com/mcp"
            value={customUrl}
            disabled={disabled || atLimit}
            onChange={(event) => setCustomUrl(event.target.value)}
            font="mono"
            autoComplete="off"
            spellCheck={false}
          />
          <Input
            aria-label="Name (optional)"
            placeholder="Name (optional)"
            className="sm:w-48"
            value={customName}
            disabled={disabled || atLimit}
            onChange={(event) => setCustomName(event.target.value)}
            autoComplete="off"
          />
          <Button
            type="submit"
            size="sm"
            disabled={disabled || atLimit || urlCheck.kind !== "valid"}
          >
            {pending === CUSTOM_TARGET ? "Connecting…" : "Add"}
          </Button>
        </form>
        {urlCheck.kind === "invalid" ? (
          <p className="mt-1.5 text-xs text-muted-foreground">{urlCheck.message}</p>
        ) : null}
        {noticeFor(CUSTOM_TARGET)}
      </SettingsRow>

      {groups.needsSignIn.length === 0 ? null : (
        <SettingsRow
          title="Needs sign-in"
          description={`${groups.needsSignIn.length} popular servers sign you in with your account, which is not supported yet. They cannot be connected until it is.`}
          control={
            <Button
              size="xs"
              variant="ghost-muted"
              aria-expanded={showNeedsSignIn}
              onClick={() => setShowNeedsSignIn((open) => !open)}
            >
              {showNeedsSignIn ? "Hide" : "Show"}
            </Button>
          }
        >
          {showNeedsSignIn ? (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {groups.needsSignIn.map((preset) => (
                <li key={preset.presetId}>
                  <Badge variant="outline">
                    <span className="inline-flex items-center gap-1.5">
                      <McpConnectorLogo
                        presetId={preset.presetId}
                        url={preset.url}
                        name={preset.name}
                        size="sm"
                      />
                      {preset.name}
                    </span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </SettingsRow>
      )}
    </>
  );
}

/**
 * Account-level MCP setup: the signed-in user's saved preset set, synced
 * through the hosted account API. Saving here and applying on another
 * computer is what makes one setup follow the account; the connectors
 * themselves still run through each environment, so agents on that computer
 * receive them in new sessions.
 */
function AccountMcpControls({
  accountApiUrl,
  connectors,
  presets,
  disabled,
  atLimit,
  onApplyPreset,
}: {
  readonly accountApiUrl: string;
  readonly connectors: ReadonlyArray<McpConnector>;
  readonly presets: ReadonlyArray<McpConnectorPreset>;
  readonly disabled: boolean;
  readonly atLimit: boolean;
  readonly onApplyPreset: (preset: McpConnectorPreset) => Promise<boolean>;
}) {
  const { getToken, isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { openAuthPrompt } = useDakConnectAuthPrompt();
  const [savedIds, setSavedIds] = useState<ReadonlyArray<string> | null>(null);
  const [busy, setBusy] = useState<"save" | "apply" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadAttemptedRef = useRef(false);

  const accountRequest = useCallback(
    async (init?: RequestInit): Promise<{ presetIds?: unknown }> => {
      const token = await getToken();
      if (!token) throw new Error("Your sign-in expired. Sign in again.");
      const response = await fetch(`${accountApiUrl}/api/account-mcp`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? "Your sign-in expired. Sign in again."
            : "Account MCPs could not be reached. Try again.",
        );
      }
      return (await response.json()) as { presetIds?: unknown };
    },
    [accountApiUrl, getToken],
  );

  useEffect(() => {
    if (!isSignedIn || loadAttemptedRef.current) return;
    loadAttemptedRef.current = true;
    void (async () => {
      try {
        const body = await accountRequest();
        setSavedIds(
          Array.isArray(body.presetIds)
            ? body.presetIds.filter((id): id is string => typeof id === "string")
            : [],
        );
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Account MCPs could not be loaded.");
      }
    })();
  }, [accountRequest, isSignedIn]);

  if (!isLoaded) return null;

  if (!isSignedIn) {
    return (
      <SettingsRow
        title="MCPs on every computer"
        description="Sign in to save this computer's MCP servers to your account and apply them on your other computers with one click."
        control={
          <Button size="xs" variant="outline" onClick={openAuthPrompt}>
            Sign in
          </Button>
        }
      />
    );
  }

  const connectedPresetIds = connectors.flatMap((c) => (c.presetId ? [c.presetId] : []));
  const savedNames =
    savedIds === null
      ? null
      : savedIds
          .map((id) => presets.find((preset) => preset.presetId === id)?.name ?? id)
          .join(", ");

  const handleSave = async () => {
    setBusy("save");
    setNotice(null);
    try {
      const body = await accountRequest({
        method: "PUT",
        body: JSON.stringify({ presetIds: connectedPresetIds }),
      });
      const saved = Array.isArray(body.presetIds)
        ? body.presetIds.filter((id): id is string => typeof id === "string")
        : connectedPresetIds;
      setSavedIds(saved);
      toastManager.add({
        type: "success",
        title: `Saved ${saved.length} MCP ${saved.length === 1 ? "server" : "servers"} to your account`,
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save to your account.");
    } finally {
      setBusy(null);
    }
  };

  const handleApply = async () => {
    if (savedIds === null) return;
    setBusy("apply");
    setNotice(null);
    try {
      const plan = planAccountMcpApply(savedIds, presets, connectors);
      let connected = 0;
      for (const preset of plan.toConnect) {
        if (await onApplyPreset(preset)) connected += 1;
      }
      const parts: Array<string> = [];
      if (connected > 0) parts.push(`Connected ${connected}`);
      if (plan.alreadyConnected > 0) {
        parts.push(`${plan.alreadyConnected} already here`);
      }
      if (plan.awaitingSignIn.length > 0) {
        parts.push(
          `${plan.awaitingSignIn.length} waiting for vendor sign-in (${plan.awaitingSignIn
            .map((preset) => preset.name)
            .join(", ")})`,
        );
      }
      setNotice(
        parts.length > 0
          ? parts.join(" · ")
          : "No saved MCPs on your account yet. Connect a server here, then Save to account.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsRow
      title="MCPs on every computer"
      description={
        savedIds === null
          ? "Loading your account MCPs…"
          : savedIds.length === 0
            ? "No MCPs saved to your account yet. Connect a server below, then save it here so your other computers get it too."
            : `Saved to your account: ${savedNames}. Apply them here, or on any other computer where you sign in.`
      }
      control={
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || busy !== null || connectedPresetIds.length === 0}
            onClick={() => void handleSave()}
          >
            {busy === "save" ? "Saving…" : "Save connected to account"}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || atLimit || busy !== null || (savedIds?.length ?? 0) === 0}
            onClick={() => void handleApply()}
          >
            {busy === "apply" ? "Applying…" : "Apply to this computer"}
          </Button>
        </div>
      }
    >
      {notice === null ? null : (
        <p role="status" className="mt-1.5 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
    </SettingsRow>
  );
}
