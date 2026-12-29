import { AuthSettingsWriteScope, type EnvironmentId, type McpConnector } from "@dak/contracts";
import { MCP_CONNECTOR_PRESETS } from "@dak/shared/mcpConnectors";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Check, Loader2, PlugZap, Search, TriangleAlert } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { McpConnectorLogo } from "~/components/settings/McpConnectorLogo";
import {
  GoogleWorkspaceSetup,
  PresetOAuthClientSetup,
} from "~/components/connectors/GoogleWorkspaceSetup";

const NO_DCR_PRESET_IDS = new Set(["github", "atlassian", "render"]);
import {
  CONNECTOR_POLL_INTERVAL_MS,
  checkCustomUrl,
  connectFailureMessage,
  connectorStatusPresentation,
  shouldPollConnectors,
} from "~/components/settings/McpConnectorsSettings.logic";
import { useEnvironmentQuery } from "~/state/query";
import { mcpConnectorEnvironment } from "~/state/mcpConnectors";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "~/components/ui/toast";

export type ConnectorRequestMatch = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly description: string;
  readonly authKind: "none" | "bearer" | "oauth" | "device_code" | "automatic";
  readonly logoKey: string;
  readonly kind: "verified" | "preset" | "custom";
  readonly connectorId?: string;
};

export type ConnectorRequestPayload = {
  readonly query: string;
  readonly matches: ReadonlyArray<ConnectorRequestMatch>;
  readonly customUrl: string | null;
};

const normalize = (value: string) => value.trim().toLowerCase();

function findConnectorForMatch(
  connectors: ReadonlyArray<McpConnector>,
  match: ConnectorRequestMatch,
): McpConnector | undefined {
  if (match.connectorId) {
    const byId = connectors.find((c) => c.connectorId === match.connectorId);
    if (byId) return byId;
  }
  const byPreset = connectors.find((c) => c.presetId === match.id);
  if (byPreset) return byPreset;
  const url = normalize(match.url);
  return connectors.find((c) => normalize(c.url) === url);
}

function findConnectorForUrl(
  connectors: ReadonlyArray<McpConnector>,
  url: string,
): McpConnector | undefined {
  const n = normalize(url);
  return connectors.find((c) => normalize(c.url) === n);
}

export function ConnectorRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly payload: ConnectorRequestPayload;
}) {
  const { environmentId, payload } = props;
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const query = useEnvironmentQuery(mcpConnectorEnvironment.list({ environmentId, input: {} }));
  const connect = useAtomCommand(mcpConnectorEnvironment.connect, { reportFailure: false });
  const disconnect = useAtomCommand(mcpConnectorEnvironment.disconnect, { reportFailure: false });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [url, setUrl] = useState(payload.customUrl ?? "");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [confirmingDisconnectId, setConfirmingDisconnectId] = useState<string | null>(null);

  const { data, refresh, dataUpdatedAt, error } = query;
  const polling = shouldPollConnectors(data);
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

  useEffect(() => {
    setUrl(payload.customUrl ?? "");
  }, [payload.customUrl]);

  const connectors = data?.connectors ?? [];
  const matches = payload.matches;
  const hasMultiple = matches.length > 1;

  const selectedMatch = useMemo(() => {
    if (matches.length === 0) return null;
    if (selectedId) return matches.find((m) => m.id === selectedId) ?? matches[0];
    const configured = matches.find((m) => findConnectorForMatch(connectors, m));
    return configured ?? matches[0];
  }, [matches, selectedId, connectors]);

  const selectedConnector = selectedMatch
    ? findConnectorForMatch(connectors, selectedMatch)
    : undefined;
  const customUrlCheck = checkCustomUrl(url);
  const customConnector =
    customUrlCheck.kind === "valid"
      ? findConnectorForUrl(connectors, customUrlCheck.url)
      : undefined;

  const activeTarget = selectedMatch ? `preset:${selectedMatch.id}` : "custom";
  const busy = pending !== null;

  const runConnect = async (
    input: { presetId?: string; url?: string; name?: string; authorizationToken?: string },
    label: string,
    target: string,
  ) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return;
    setPending(target);
    setNotice(null);
    try {
      const result = await connect({ environmentId, input });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      const status = result.value.connector.status;
      const authorizationUrl = result.value.authorizationUrl;
      if (authorizationUrl) {
        setAuthUrl(authorizationUrl);
        const opened = window.open(authorizationUrl, "_blank", "noopener,noreferrer");
        if (opened === null) {
          setNotice("Your browser blocked the sign-in window. Use the link below instead.");
        }
        toastManager.add({
          type: "warning",
          title: `${label} needs sign-in`,
          description: "Finish sign-in in your browser. This card will update automatically.",
        });
      } else if (status === "connected") {
        setAuthUrl(null);
        toastManager.add({ type: "success", title: `${label} connected` });
      } else {
        toastManager.add({
          type: "warning",
          title: `${label} ${status === "unreachable" ? "couldn't be reached" : "needs attention"}`,
          description: "You can retry from here or from Settings → Connectors.",
        });
      }
      refresh();
    } finally {
      setPending(null);
      setToken("");
    }
  };

  const runDisconnect = async (connector: McpConnector) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return;
    const target = `remove:${connector.connectorId}`;
    setPending(target);
    setNotice(null);
    try {
      const result = await disconnect({
        environmentId,
        input: { connectorId: connector.connectorId },
      });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      toastManager.add({ type: "success", title: `${connector.name} disconnected` });
      setAuthUrl(null);
      refresh();
    } finally {
      setPending(null);
    }
  };

  const showCustom = matches.length === 0;
  const fallbackPresets =
    showCustom && !payload.customUrl
      ? MCP_CONNECTOR_PRESETS.filter((p) => p.auth === "oauth").slice(0, 6)
      : [];

  const disconnectButton = (connector: McpConnector) => {
    const confirming = confirmingDisconnectId === connector.connectorId;
    return (
      <Button
        size="sm"
        variant="ghost"
        disabled={busy || !canConfigure}
        onClick={() => {
          if (!confirming) {
            setConfirmingDisconnectId(connector.connectorId);
            return;
          }
          setConfirmingDisconnectId(null);
          void runDisconnect(connector);
        }}
      >
        {pending === `remove:${connector.connectorId}` ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : null}
        {confirming ? "Confirm disconnect" : "Disconnect"}
      </Button>
    );
  };

  const submitSelected = () => {
    if (!selectedMatch) return;
    void runConnect(
      {
        presetId: selectedMatch.id,
        ...(token.trim().length > 0 ? { authorizationToken: token.trim() } : {}),
      },
      selectedMatch.name,
      activeTarget,
    );
  };

  const submitCustom = () => {
    if (customUrlCheck.kind !== "valid") return;
    void runConnect(
      {
        url: customUrlCheck.url,
        ...(token.trim().length > 0 ? { authorizationToken: token.trim() } : {}),
      },
      customUrlCheck.url,
      "custom",
    );
  };

  return (
    <div className="my-2 rounded-xl border border-border/70 bg-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70 text-muted-foreground">
            {selectedMatch ? (
              <McpConnectorLogo
                presetId={selectedMatch.id}
                url={selectedMatch.url}
                name={selectedMatch.name}
                size="sm"
              />
            ) : (
              <PlugZap className="size-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <div className="text-sm font-medium text-foreground">
                {selectedMatch
                  ? selectedMatch.name
                  : payload.customUrl
                    ? (() => {
                        try {
                          return new URL(payload.customUrl).hostname;
                        } catch {
                          return "MCP server";
                        }
                      })()
                    : "Connect a service"}
              </div>
              {selectedConnector ? (
                <Badge
                  variant={connectorStatusPresentation(selectedConnector.status).variant}
                  size="sm"
                >
                  {connectorStatusPresentation(selectedConnector.status).label}
                </Badge>
              ) : customConnector ? (
                <Badge
                  variant={connectorStatusPresentation(customConnector.status).variant}
                  size="sm"
                >
                  {connectorStatusPresentation(customConnector.status).label}
                </Badge>
              ) : (
                <Badge variant="secondary" size="sm">
                  Not connected
                </Badge>
              )}
            </div>
            <div className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
              {selectedMatch
                ? selectedMatch.description
                : payload.customUrl
                  ? `Connect ${payload.customUrl} so the agent can use its tools.`
                  : "Add an MCP server by URL. Once connected, its tools are available to the agent."}
            </div>
          </div>
        </div>
        <Link
          to="/settings/connectors"
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          Manage
          <ArrowUpRight className="size-3" />
        </Link>
      </div>

      {hasMultiple ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
            <Search className="size-3" />
            Pick a service
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {matches.map((match) => {
              const conn = findConnectorForMatch(connectors, match);
              const active = selectedMatch?.id === match.id;
              return (
                <button
                  key={match.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedId(match.id);
                    setNotice(null);
                    setToken("");
                    setAuthUrl(null);
                    setConfirmingDisconnectId(null);
                  }}
                  className={[
                    "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                    active
                      ? "border-primary/40 bg-primary/5 text-foreground"
                      : "border-border/60 bg-background/40 text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                  ].join(" ")}
                >
                  <McpConnectorLogo
                    presetId={match.id}
                    url={match.url}
                    name={match.name}
                    size="sm"
                  />
                  <span className="min-w-0 flex-1 truncate text-2xs font-medium">{match.name}</span>
                  {conn?.status === "connected" ? (
                    <Check className="size-3.5 shrink-0 text-success" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {showCustom && fallbackPresets.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1.5 text-2xs font-medium text-muted-foreground">Popular services</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {fallbackPresets.map((service) => {
              const conn = connectors.find(
                (c) =>
                  c.presetId === service.presetId || normalize(c.url) === normalize(service.url),
              );
              return (
                <div
                  key={service.presetId}
                  className="flex items-center gap-1 rounded-lg border border-border/60 bg-background/40 px-1 py-1 text-muted-foreground transition-colors focus-within:text-foreground hover:text-foreground"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void runConnect(
                        { presetId: service.presetId },
                        service.name,
                        `preset:${service.presetId}`,
                      );
                    }}
                    disabled={busy || !canConfigure}
                    aria-label={`Connect ${service.name}`}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left disabled:opacity-60"
                  >
                    <McpConnectorLogo
                      presetId={service.presetId}
                      url={service.url}
                      name={service.name}
                      size="sm"
                    />
                    <span className="min-w-0 flex-1 truncate text-2xs font-medium">
                      {service.name}
                    </span>
                    {conn?.status === "connected" ? (
                      <Check className="size-3.5 shrink-0 text-success" />
                    ) : pending === `preset:${service.presetId}` ? (
                      <Loader2 className="size-3.5 shrink-0 animate-spin" />
                    ) : null}
                  </button>
                  {conn !== undefined ? disconnectButton(conn) : null}
                </div>
              );
            })}
          </div>
          <div className="mb-1.5 mt-3 text-2xs font-medium text-muted-foreground">
            Or connect by URL
          </div>
        </div>
      ) : null}

      <div className="mt-3 flex flex-col gap-2">
        {selectedMatch && selectedConnector?.status === "connected" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-md bg-success/10 px-2 py-1 text-2xs text-success">
              <Check className="size-3.5" />
              Connected
            </div>
            {disconnectButton(selectedConnector)}
          </div>
        ) : selectedMatch?.id.startsWith("google-") && data?.googleSetup?.configured === false ? (
          <GoogleWorkspaceSetup
            environmentId={environmentId}
            status={data.googleSetup}
            disabled={busy || !canConfigure}
            compact
            onSaved={() => refresh()}
          />
        ) : selectedMatch ? (
          <div className="flex flex-col gap-2">
            {NO_DCR_PRESET_IDS.has(selectedMatch.id) &&
            data?.googleSetup &&
            (data.oauthClients?.find((client) => client.presetId === selectedMatch.id)
              ?.configured ?? false) === false ? (
              <PresetOAuthClientSetup
                environmentId={environmentId}
                presetId={selectedMatch.id}
                presetName={selectedMatch.name}
                callbackUri={data.googleSetup.callbackUri}
                configured={false}
                disabled={busy || !canConfigure}
                compact
                onSaved={() => refresh()}
              />
            ) : null}
            {selectedMatch.authKind === "bearer" || selectedMatch.authKind === "automatic" ? (
              <Input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitSelected();
                  }
                }}
                placeholder="Access token (if required)"
                aria-label="Access token"
                className="h-8"
                type="password"
                autoComplete="off"
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={busy || !canConfigure} onClick={submitSelected}>
                {pending === activeTarget ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PlugZap className="size-3.5" />
                )}
                {selectedConnector?.status === "needs-sign-in" ||
                selectedConnector?.status === "unreachable"
                  ? "Reconnect"
                  : "Connect"}
              </Button>
              {selectedMatch.authKind === "oauth" || selectedMatch.authKind === "device_code" ? (
                <span className="text-2xs text-muted-foreground">
                  You’ll finish sign-in in your browser.
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Input
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setToken("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitCustom();
                }
              }}
              placeholder="https://mcp.example.com/mcp"
              aria-label="MCP server URL"
              className="h-8"
              autoComplete="off"
            />
            <Input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitCustom();
                }
              }}
              placeholder="Access token (optional)"
              aria-label="Access token"
              className="h-8"
              type="password"
              autoComplete="off"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={busy || !canConfigure || customUrlCheck.kind !== "valid"}
                onClick={submitCustom}
              >
                {pending === "custom" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PlugZap className="size-3.5" />
                )}
                {customConnector ? "Reconnect" : "Connect"}
              </Button>
              {customConnector ? disconnectButton(customConnector) : null}
              {url.length > 0 && customUrlCheck.kind === "invalid" ? (
                <span className="text-2xs text-destructive">Enter a valid http(s) MCP URL.</span>
              ) : null}
            </div>
          </div>
        )}

        {notice ? (
          <div className="flex items-start gap-1.5 rounded-md bg-destructive/8 px-2 py-1.5 text-2xs text-destructive">
            <TriangleAlert className="mt-0.5 size-3 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}

        {authUrl ? (
          <a
            href={authUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-2xs text-primary underline-offset-2 hover:underline"
          >
            Open sign-in page
            <ArrowUpRight className="size-3" />
          </a>
        ) : null}
        {selectedConnector?.status === "needs-sign-in" ? (
          <div className="text-2xs text-muted-foreground">
            Sign-in required. Click Connect to continue.
          </div>
        ) : null}
      </div>

      <div className="mt-3 border-t border-border/50 pt-2 text-3xs text-muted-foreground/80">
        Synced with Settings → Connectors. The agent can use it on the next message.
      </div>
    </div>
  );
}

export function parseConnectorRequestPayload(value: unknown): ConnectorRequestPayload | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.query !== "string") return null;
  const matches = Array.isArray(r.matches)
    ? r.matches.flatMap((m): ConnectorRequestMatch[] => {
        if (typeof m !== "object" || m === null) return [];
        const x = m as Record<string, unknown>;
        if (typeof x.id !== "string" || typeof x.name !== "string" || typeof x.url !== "string")
          return [];
        if (
          typeof x.description !== "string" ||
          typeof x.logoKey !== "string" ||
          typeof x.kind !== "string"
        )
          return [];
        const authKind = x.authKind;
        if (
          authKind !== "none" &&
          authKind !== "bearer" &&
          authKind !== "oauth" &&
          authKind !== "device_code" &&
          authKind !== "automatic"
        ) {
          return [];
        }
        if (x.kind !== "verified" && x.kind !== "preset" && x.kind !== "custom") return [];
        const connectorId = typeof x.connectorId === "string" ? x.connectorId : undefined;
        return [
          {
            id: x.id,
            name: x.name,
            url: x.url,
            description: x.description,
            authKind,
            logoKey: x.logoKey,
            kind: x.kind,
            ...(connectorId ? { connectorId } : {}),
          },
        ];
      })
    : [];
  const customUrl = typeof r.customUrl === "string" ? r.customUrl : null;
  return { query: r.query, matches, customUrl };
}
