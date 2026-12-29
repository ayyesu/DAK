import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type McpConnector,
  type McpConnectorPreset,
} from "@dak/contracts";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  currentRoutePath,
  readStoredGithubAccount,
  refreshGithubAccount,
  startGithubSignIn,
  useGithubAccount,
} from "~/cloud/githubAccount";
import { resolveAccountApiUrl, resolveHostedGatewayUrl } from "~/cloud/publicConfig";

import { requestConfirmDialog } from "~/confirmDialog";
import { useEnvironmentQuery } from "~/state/query";
import { mcpConnectorEnvironment } from "~/state/mcpConnectors";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { toastManager } from "~/components/ui/toast";
import {
  CONNECTOR_POLL_INTERVAL_MS,
  checkCustomUrl,
  connectFailureMessage,
  connectorDisplayUrl,
  connectorStatusPresentation,
  gatewayConsoleUrl,
  groupPresets,
  POPULAR_MCP_SERVICES,
  planAccountMcpApply,
  shouldPollConnectors,
} from "~/components/settings/McpConnectorsSettings.logic";
import { McpConnectorLogo } from "~/components/settings/McpConnectorLogo";
import {
  GoogleWorkspaceSetup,
  PresetOAuthClientSetup,
} from "~/components/connectors/GoogleWorkspaceSetup";
import { SettingsRow } from "~/components/settings/settingsLayout";

/** Outcome of one connect attempt: stored-and-usable, stored-but-awaiting
 * vendor sign-in, or not stored (caller keeps the user's inputs for retry). */
type ConnectOutcome = "connected" | "pending" | "failed";

/** Presets whose authorization server has no dynamic client registration. */
const NO_DCR_PRESET_IDS = new Set(["github", "atlassian", "render"]);

const CUSTOM_TARGET = "custom";
const OPENCONNECTOR_TARGET = "open-connector";
const OPENCONNECTOR_DEFAULT_URL = "http://localhost:3000/mcp";

export function McpConnectorsControls({ environmentId }: { environmentId: EnvironmentId }) {
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const query = useEnvironmentQuery(mcpConnectorEnvironment.list({ environmentId, input: {} }));
  const connect = useAtomCommand(mcpConnectorEnvironment.connect, { reportFailure: false });
  const ensureLocalGateway = useAtomCommand(mcpConnectorEnvironment.ensureLocalGateway, {
    reportFailure: false,
  });
  const disconnect = useAtomCommand(mcpConnectorEnvironment.disconnect, { reportFailure: false });
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ target: string; message: string } | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [customToken, setCustomToken] = useState("");
  const [presetQuery, setPresetQuery] = useState("");
  const [openConnectorUrl, setOpenConnectorUrl] = useState(OPENCONNECTOR_DEFAULT_URL);
  const [openConnectorToken, setOpenConnectorToken] = useState("");
  const [showSelfHostedGateway, setShowSelfHostedGateway] = useState(false);
  const [gatewayBusy, setGatewayBusy] = useState<"local" | "tunnel" | null>(null);
  const [gatewayNotice, setGatewayNotice] = useState<string | null>(null);
  const [pendingAuth, setPendingAuth] = useState<{ target: string; url: string } | null>(null);
  const googleSetupRef = useRef<HTMLDivElement | null>(null);

  const { data, refresh, dataUpdatedAt, error } = query;
  const polling = shouldPollConnectors(data);
  // The server answers fast and finishes slow health checks in the background,
  // so read again until it says the pass is over.
  useEffect(() => {
    if (!polling) return;
    const timer = setTimeout(refresh, CONNECTOR_POLL_INTERVAL_MS);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
    // `error` is a deliberate dep: dataUpdatedAt freezes across failed
    // refreshes, so without it a failure would stop polling for good.
  }, [polling, refresh, dataUpdatedAt, error]);

  const busy = pending !== null;
  const disabled = !canConfigure || busy;
  const connectors = data?.connectors ?? [];
  const groups = groupPresets(data?.presets ?? [], connectors);
  const presetQueryNormalized = presetQuery.trim().toLowerCase();
  const visiblePresets =
    presetQueryNormalized.length === 0
      ? groups.available
      : groups.available.filter((preset) => {
          const haystack = `${preset.name} ${preset.presetId} ${preset.url}`.toLowerCase();
          return haystack.includes(presetQueryNormalized);
        });
  const atLimit = data !== null && data.remaining === 0;
  const urlCheck = checkCustomUrl(customUrl);
  const hostedGatewayUrl = resolveHostedGatewayUrl();

  const runConnect = async (
    target: string,
    input: { presetId?: string; url?: string; name?: string; authorizationToken?: string },
    label: string,
  ): Promise<ConnectOutcome> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return "failed";
    if (input.presetId?.startsWith("google-") && data?.googleSetup?.configured === false) {
      setNotice({ target, message: "Finish Google Workspace setup first, then connect." });
      googleSetupRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return "failed";
    }
    setPending(target);
    setNotice(null);
    try {
      const result = await connect({ environmentId, input });
      if (result._tag === "Failure") {
        setNotice({ target, message: connectFailureMessage(squashAtomCommandFailure(result)) });
        return "failed";
      }
      const { status } = result.value.connector;
      const { authorizationUrl } = result.value;
      if (authorizationUrl !== undefined) {
        setPendingAuth({ target, url: authorizationUrl });
        toastManager.add({
          type: "warning",
          title: `${label} needs sign-in`,
          description: "Finish signing in in your browser — this page updates on its own.",
        });
        refresh();
        return "pending";
      }
      if (status === "connected") {
        setPendingAuth((current) => (current?.target === target ? null : current));
        toastManager.add({ type: "success", title: `${label} is connected` });
        refresh();
        return "connected";
      }
      toastManager.add({
        type: "warning",
        title: `${label} is still ${status === "unreachable" ? "unreachable" : "signed out"}`,
      });
      refresh();
      return "failed";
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
    const token = customToken.trim();
    const outcome = await runConnect(
      CUSTOM_TARGET,
      {
        url: urlCheck.url,
        ...(token.length > 0 ? { authorizationToken: token } : {}),
      },
      connectorDisplayUrl(urlCheck.url),
    );
    if (outcome === "connected") {
      setCustomUrl("");
      setCustomToken("");
    } else if (outcome === "pending") {
      setCustomToken("");
    }
  };

  const openConnectorCheck = checkCustomUrl(openConnectorUrl);
  const handleOpenConnectorSubmit = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (openConnectorCheck.kind !== "valid" || disabled || atLimit) return;
    const token = openConnectorToken.trim();
    const outcome = await runConnect(
      OPENCONNECTOR_TARGET,
      {
        url: openConnectorCheck.url,
        name: "Services gateway",
        ...(token.length > 0 ? { authorizationToken: token } : {}),
      },
      "Services gateway",
    );
    if (outcome !== "failed") {
      setOpenConnectorToken("");
    }
  };

  const handleEnsureLocalGateway = async (mode: "local" | "tunnel") => {
    setGatewayBusy(mode);
    setGatewayNotice(null);
    try {
      const trimmed = openConnectorToken.trim();
      const result = await ensureLocalGateway({
        environmentId,
        input: { mode, ...(trimmed.length > 0 ? { runtimeToken: trimmed } : {}) },
      });
      if (result._tag === "Failure") {
        setGatewayNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      const { status, endpointUrl, runtimeToken, detail } = result.value;
      if (endpointUrl !== undefined) {
        setOpenConnectorUrl(endpointUrl);
      }
      if (endpointUrl !== undefined && status !== "failed" && status !== "docker-missing") {
        await runConnect(
          OPENCONNECTOR_TARGET,
          {
            url: endpointUrl,
            name: "Services gateway",
            ...(runtimeToken !== undefined
              ? { authorizationToken: runtimeToken }
              : trimmed.length > 0
                ? { authorizationToken: trimmed }
                : {}),
          },
          "Services gateway",
        );
      }
      setGatewayNotice(
        detail ??
          (mode === "tunnel" && status === "started"
            ? "Public tunnel live — anyone with this link can reach your gateway (token required). It stops when DAK exits."
            : status === "running"
              ? "Gateway already running locally."
              : status === "started"
                ? "Gateway started locally."
                : null),
      );
    } finally {
      setGatewayBusy(null);
    }
  };

  const handleHostedGatewayConnect = () => {
    if (hostedGatewayUrl === null || disabled || atLimit) return;
    void runConnect(
      OPENCONNECTOR_TARGET,
      { url: hostedGatewayUrl, name: "Services gateway" },
      "Services gateway",
    );
  };

  const existingOpenConnector = connectors.find(
    (connector) => connector.name === "Services gateway",
  );
  const openConnectorDraft =
    openConnectorToken.trim().length > 0 && openConnectorCheck.kind === "valid"
      ? { endpointUrl: openConnectorCheck.url, hasToken: true }
      : existingOpenConnector !== undefined
        ? { endpointUrl: existingOpenConnector.url, hasToken: false }
        : null;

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

  const authLinkFor = (target: string) =>
    pendingAuth?.target === target ? (
      <p className="mt-1.5 text-xs">
        <a
          href={pendingAuth.url}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          Continue sign-in in your browser ↗
        </a>
      </p>
    ) : null;

  const gatewayStatusByKey = new Map(
    (data.gatewayServices ?? []).map((service) => [service.serviceId.toLowerCase(), service]),
  );

  const accountApiUrl = resolveAccountApiUrl();
  const gatewayConsole = gatewayConsoleUrl(hostedGatewayUrl ?? openConnectorUrl);

  return (
    <>
      <SettingsRow
        title="Connected servers"
        description="Agents in this environment can use tools from connected MCP servers. New connections apply on the next message."
        control={
          data.checking ? (
            <span className="text-xs text-muted-foreground" role="status">
              Checking…
            </span>
          ) : null
        }
      />

      <details className="border-t pt-3">
        <summary className="cursor-pointer text-sm font-medium text-foreground">
          Advanced: services gateway
        </summary>
        <p className="mt-1 text-xs text-muted-foreground">
          Optional gateway for connecting many apps (GitHub, Slack, Notion, etc.) through one
          endpoint.
        </p>
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2.5">
              <McpConnectorLogo presetId={null} url={openConnectorUrl} name="Services gateway" />
              <span>Your services gateway</span>
            </span>
          }
          description={
            hostedGatewayUrl !== null
              ? "Connect your apps once — GitHub, Slack, Gmail, Notion and 1,700+ more — and agents here can use them in new sessions. One click signs you in to the hosted gateway; set up each service in its console. Tokens stay on this computer; your account syncs only the endpoint choice."
              : "Connect your apps once — GitHub, Slack, Gmail, Notion and 1,700+ more — and agents here can use them in new sessions. Point this at your gateway runtime (run it locally with Docker, or use a hosted one), paste its token if it asks for one, then set up each service in its console. Tokens stay on this computer; your account syncs only the endpoint URL."
          }
        >
          {hostedGatewayUrl !== null && !showSelfHostedGateway ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={disabled || atLimit} onClick={handleHostedGatewayConnect}>
                {pending === OPENCONNECTOR_TARGET ? "Connecting…" : "Connect hosted gateway"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowSelfHostedGateway(true)}>
                Use your own gateway
              </Button>
            </div>
          ) : (
            <>
              <form
                className="mt-3 flex flex-col gap-2 sm:flex-row"
                onSubmit={handleOpenConnectorSubmit}
              >
                <Input
                  aria-label="Gateway URL"
                  aria-invalid={openConnectorCheck.kind === "invalid"}
                  placeholder={OPENCONNECTOR_DEFAULT_URL}
                  value={openConnectorUrl}
                  disabled={disabled || atLimit}
                  onChange={(event) => setOpenConnectorUrl(event.target.value)}
                  font="mono"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Input
                  aria-label="Gateway token (optional)"
                  type="password"
                  placeholder="Gateway token (optional)"
                  className="sm:w-56"
                  value={openConnectorToken}
                  disabled={disabled || atLimit}
                  onChange={(event) => setOpenConnectorToken(event.target.value)}
                  autoComplete="off"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={disabled || atLimit || openConnectorCheck.kind !== "valid"}
                >
                  {pending === OPENCONNECTOR_TARGET ? "Connecting…" : "Connect"}
                </Button>
              </form>
              {openConnectorCheck.kind === "invalid" ? (
                <p className="mt-1.5 text-xs text-muted-foreground">{openConnectorCheck.message}</p>
              ) : null}
              {hostedGatewayUrl !== null ? (
                <p className="mt-2">
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    onClick={() => setShowSelfHostedGateway(false)}
                  >
                    Use the hosted gateway instead
                  </button>
                </p>
              ) : null}
            </>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {POPULAR_MCP_SERVICES.map((service) => (
              <div
                key={service.serviceId}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2.5"
              >
                <span className="inline-flex min-w-0 items-center gap-2.5">
                  <McpConnectorLogo presetId={service.serviceId} url="" name={service.name} />
                  <span className="truncate text-sm">{service.name}</span>
                </span>
                {gatewayStatusByKey.get(service.serviceId.toLowerCase())?.connected ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-success-foreground">
                    <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                    Connected
                  </span>
                ) : gatewayConsole === null ? (
                  <span className="shrink-0 text-xs text-muted-foreground">Set up</span>
                ) : (
                  <a
                    href={gatewayConsole}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    Set up ↗
                  </a>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Self-host with <code className="font-mono">docker compose up</code>{" "}
            (ghcr.io/oomol-lab/open-connector) or use a hosted gateway.{" "}
            <a
              href="https://github.com/oomol-lab/open-connector"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              How gateways work
            </a>
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || gatewayBusy !== null}
              onClick={() => void handleEnsureLocalGateway("local")}
            >
              {gatewayBusy === "local" ? "Starting…" : "Start local gateway"}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || gatewayBusy !== null}
              onClick={() => void handleEnsureLocalGateway("tunnel")}
            >
              {gatewayBusy === "tunnel" ? "Starting…" : "Start public tunnel"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Runs the gateway on this computer via Docker; the tunnel makes it reachable from your
              other devices.
            </span>
          </div>
          {gatewayNotice === null ? null : (
            <p role="status" className="mt-2 text-xs text-muted-foreground">
              {gatewayNotice}
            </p>
          )}
          {noticeFor(OPENCONNECTOR_TARGET)}
          {authLinkFor(OPENCONNECTOR_TARGET)}
        </SettingsRow>
      </details>

      {accountApiUrl !== null ? (
        <AccountMcpControls
          accountApiUrl={accountApiUrl}
          connectors={connectors}
          presets={data.presets}
          disabled={disabled}
          atLimit={atLimit}
          openConnectorDraft={openConnectorDraft}
          onApplyOpenConnectorSetup={(endpointUrl) => setOpenConnectorUrl(endpointUrl)}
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
                  {connector.tools && connector.tools.length > 0 ? (
                    <span className="block">
                      Tools: {connector.tools.slice(0, 6).join(", ")}
                      {connector.tools.length > 6 ? `, +${connector.tools.length - 6} more` : ""}
                    </span>
                  ) : null}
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
                      {pending === `retry:${connector.connectorId}`
                        ? "Checking…"
                        : connector.status === "needs-sign-in"
                          ? "Continue sign-in"
                          : "Retry"}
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
              {connector.status === "needs-sign-in" &&
              connector.presetId !== null &&
              NO_DCR_PRESET_IDS.has(connector.presetId) &&
              data?.googleSetup ? (
                <PresetOAuthClientSetup
                  environmentId={environmentId}
                  presetId={connector.presetId}
                  presetName={connector.name}
                  callbackUri={data.googleSetup.callbackUri}
                  configured={
                    data.oauthClients?.find((client) => client.presetId === connector.presetId)
                      ?.configured ?? false
                  }
                  disabled={disabled}
                  onSaved={() => refresh()}
                />
              ) : null}
              {authLinkFor(`retry:${connector.connectorId}`)}
              {noticeFor(`retry:${connector.connectorId}`) ??
                noticeFor(`remove:${connector.connectorId}`)}
            </SettingsRow>
          );
        })
      )}

      {data?.googleSetup ? (
        <div ref={googleSetupRef}>
          <SettingsRow
            title="Google Workspace"
            description="One Google OAuth client unlocks every Google service in this environment."
          >
            <GoogleWorkspaceSetup
              environmentId={environmentId}
              status={data.googleSetup}
              disabled={disabled}
              onSaved={() => refresh()}
            />
          </SettingsRow>
        </div>
      ) : null}

      <SettingsRow
        title="Add a connector"
        description="Connect a supported service, or add any remote MCP server by URL."
      >
        <div className="mt-3">
          <Input
            aria-label="Search connectors"
            placeholder="Search connectors..."
            value={presetQuery}
            disabled={disabled}
            onChange={(event) => setPresetQuery(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </SettingsRow>

      {visiblePresets.length === 0 && presetQueryNormalized.length > 0 ? (
        <SettingsRow
          title="No matching connectors"
          description="Try a different name, or add the server URL below."
        />
      ) : null}

      {visiblePresets.map((preset) => (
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
          {NO_DCR_PRESET_IDS.has(preset.presetId) && data?.googleSetup ? (
            <PresetOAuthClientSetup
              environmentId={environmentId}
              presetId={preset.presetId}
              presetName={preset.name}
              callbackUri={data.googleSetup.callbackUri}
              configured={
                data.oauthClients?.find((client) => client.presetId === preset.presetId)
                  ?.configured ?? false
              }
              disabled={disabled}
              onSaved={() => refresh()}
            />
          ) : null}
          {authLinkFor(`preset:${preset.presetId}`)}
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
            aria-label="Access token (optional)"
            type="password"
            placeholder="Access token (optional)"
            className="sm:w-48"
            value={customToken}
            disabled={disabled || atLimit}
            onChange={(event) => setCustomToken(event.target.value)}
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
        {authLinkFor(CUSTOM_TARGET)}
      </SettingsRow>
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
interface AccountOpenConnectorSetup {
  readonly endpointUrl: string;
  readonly hasToken: boolean;
}

function AccountMcpControls({
  accountApiUrl,
  connectors,
  presets,
  disabled,
  atLimit,
  openConnectorDraft,
  onApplyOpenConnectorSetup,
  onApplyPreset,
}: {
  readonly accountApiUrl: string;
  readonly connectors: ReadonlyArray<McpConnector>;
  readonly presets: ReadonlyArray<McpConnectorPreset>;
  readonly disabled: boolean;
  readonly atLimit: boolean;
  readonly openConnectorDraft: AccountOpenConnectorSetup | null;
  readonly onApplyOpenConnectorSetup: (endpointUrl: string) => void;
  readonly onApplyPreset: (preset: McpConnectorPreset) => Promise<ConnectOutcome>;
}) {
  const account = useGithubAccount();
  const isSignedIn = account !== null;
  const [savedIds, setSavedIds] = useState<ReadonlyArray<string> | null>(null);
  const [savedOpenConnector, setSavedOpenConnector] = useState<AccountOpenConnectorSetup | null>(
    null,
  );
  const [busy, setBusy] = useState<"save" | "apply" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadAttemptedRef = useRef(false);

  const accountRequest = useCallback(
    async (init?: RequestInit): Promise<{ presetIds?: unknown; openConnector?: unknown }> => {
      const token = readStoredGithubAccount()?.token;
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
      return (await response.json()) as { presetIds?: unknown; openConnector?: unknown };
    },
    [accountApiUrl],
  );

  const readOpenConnector = useCallback((value: unknown): AccountOpenConnectorSetup | null => {
    if (typeof value !== "object" || value === null) return null;
    const { endpointUrl, hasToken } = value as Record<string, unknown>;
    return typeof endpointUrl === "string" && endpointUrl.length > 0
      ? { endpointUrl, hasToken: hasToken === true }
      : null;
  }, []);

  const handleSignIn = () => {
    setNotice(null);
    void startGithubSignIn({ next: currentRoutePath() }).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : "GitHub sign-in could not be opened.");
    });
  };

  useEffect(() => {
    if (!isSignedIn) {
      loadAttemptedRef.current = false;
      setSavedIds(null);
      setSavedOpenConnector(null);
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (!isSignedIn || loadAttemptedRef.current) return;
    loadAttemptedRef.current = true;
    void (async () => {
      try {
        await refreshGithubAccount();
        const body = await accountRequest();
        setSavedIds(
          Array.isArray(body.presetIds)
            ? body.presetIds.filter((id): id is string => typeof id === "string")
            : [],
        );
        setSavedOpenConnector(readOpenConnector(body.openConnector));
      } catch (error) {
        loadAttemptedRef.current = false;
        setNotice(error instanceof Error ? error.message : "Account MCPs could not be loaded.");
      }
    })();
  }, [accountRequest, isSignedIn, readOpenConnector]);

  if (!isSignedIn) {
    return (
      <SettingsRow
        title="MCPs on every computer"
        description="Sign in with GitHub to save this computer's MCP servers to your account and apply them on your other computers with one click."
        control={
          <Button size="xs" variant="outline" onClick={handleSignIn}>
            Sign in with GitHub
          </Button>
        }
      >
        {notice !== null ? (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            {notice}
          </p>
        ) : null}
      </SettingsRow>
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
        body: JSON.stringify({
          presetIds: connectedPresetIds,
          ...(openConnectorDraft === null ? {} : { openConnector: openConnectorDraft }),
        }),
      });
      const saved = Array.isArray(body.presetIds)
        ? body.presetIds.filter((id): id is string => typeof id === "string")
        : connectedPresetIds;
      setSavedIds(saved);
      if (openConnectorDraft !== null) {
        setSavedOpenConnector(readOpenConnector(body.openConnector) ?? openConnectorDraft);
      }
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
      let awaitingSignIn = plan.awaitingSignIn.length;
      for (const preset of plan.toConnect) {
        const outcome = await onApplyPreset(preset);
        if (outcome === "connected") connected += 1;
        else if (outcome === "pending") awaitingSignIn += 1;
      }
      const parts: Array<string> = [];
      if (savedOpenConnector !== null) {
        const alreadyHere = connectors.some(
          (connector) => connector.url === savedOpenConnector.endpointUrl,
        );
        if (alreadyHere) {
          parts.push("Services gateway already here");
        } else {
          onApplyOpenConnectorSetup(savedOpenConnector.endpointUrl);
          parts.push(
            savedOpenConnector.hasToken
              ? "Services gateway endpoint filled from your account — paste your gateway token below to finish"
              : "Services gateway endpoint filled from your account",
          );
        }
      }
      if (connected > 0) parts.push(`Connected ${connected}`);
      if (plan.alreadyConnected > 0) {
        parts.push(`${plan.alreadyConnected} already here`);
      }
      if (awaitingSignIn > 0) {
        const names = plan.awaitingSignIn.map((preset) => preset.name).join(", ");
        parts.push(
          names.length > 0
            ? `${awaitingSignIn} waiting for vendor sign-in (${names})`
            : `${awaitingSignIn} waiting for vendor sign-in`,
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
          : savedIds.length === 0 && savedOpenConnector === null
            ? "No MCPs saved to your account yet. Connect a server below, then save it here so your other computers get it too."
            : `Saved to your account: ${[savedNames, savedOpenConnector === null ? null : `Services gateway (${savedOpenConnector.endpointUrl})`].filter(Boolean).join(", ") || "nothing yet"}. Apply them here, or on any other computer where you sign in. Gateway tokens stay on each computer and are never synced.`
      }
      control={
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={
              disabled ||
              busy !== null ||
              (connectedPresetIds.length === 0 && openConnectorDraft === null)
            }
            onClick={() => void handleSave()}
          >
            {busy === "save" ? "Saving…" : "Save connected to account"}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={
              disabled ||
              atLimit ||
              busy !== null ||
              ((savedIds?.length ?? 0) === 0 && savedOpenConnector === null)
            }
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
