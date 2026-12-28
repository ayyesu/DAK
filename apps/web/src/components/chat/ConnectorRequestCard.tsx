import { AuthSettingsWriteScope, type EnvironmentId, type McpConnector } from "@dak/contracts";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Check, Loader2, PlugZap, Search, TriangleAlert } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { McpConnectorLogo } from "~/components/settings/McpConnectorLogo";
import {
  CONNECTOR_POLL_INTERVAL_MS,
  checkCustomUrl,
  connectFailureMessage,
  connectorStatusPresentation,
  POPULAR_MCP_SERVICES,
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

function statusBadgeVariant(status: string): "success" | "warning" | "danger" | "muted" {
  const p = connectorStatusPresentation(status as never);
  return p.variant;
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

  const { data, refresh, dataUpdatedAt } = query;
  const polling = shouldPollConnectors(data);
  useEffect(() => {
    if (!polling) return;
    const timer = setTimeout(refresh, CONNECTOR_POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [polling, refresh, dataUpdatedAt]);

  const connectors = data?.connectors ?? [];
  const matches = payload.matches;
  const hasMultiple = matches.length > 1;

  const selectedMatch = useMemo(() => {
    if (matches.length === 0) return null;
    if (selectedId) return matches.find((m) => m.id === selectedId) ?? matches[0];
    // prefer an already-configured match, else first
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
        window.open(authorizationUrl, "_blank", "noopener,noreferrer");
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
      refresh();
    } finally {
      setPending(null);
    }
  };

  const showCustom = matches.length === 0;
  const fallbackPresets =
    showCustom && !payload.customUrl
      ? POPULAR_MCP_SERVICES.filter((service) => service.kind === "verified").slice(0, 6)
      : [];

  return (
    <div className="not-prose my-2 rounded-xl border border-border/70 bg-[linear-gradient(180deg,color-mix(in_oklab,var(--color-surface-1)_92%,transparent),color-mix(in_oklab,var(--color-surface-2)_78%,transparent))] p-3 shadow-[0_1px_0_rgba(255,255,255,0.03)_inset]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70 text-muted-foreground">
            {selectedMatch ? (
              <McpConnectorLogo
                logoKey={selectedMatch.logoKey}
                name={selectedMatch.name}
                className="size-4.5"
              />
            ) : (
              <PlugZap className="size-4.5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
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
                  variant={statusBadgeVariant(selectedConnector.status)}
                  className="h-5 px-1.5 text-[10px]"
                >
                  {connectorStatusPresentation(selectedConnector.status).label}
                </Badge>
              ) : showCustom && customConnector ? (
                <Badge
                  variant={statusBadgeVariant(customConnector.status)}
                  className="h-5 px-1.5 text-[10px]"
                >
                  {connectorStatusPresentation(customConnector.status).label}
                </Badge>
              ) : (
                <Badge variant="muted" className="h-5 px-1.5 text-[10px]">
                  Not connected
                </Badge>
              )}
            </div>
            <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {selectedMatch
                ? selectedMatch.description
                : "Add an MCP server by URL. Once connected, its tools are available to the agent."}
            </div>
          </div>
        </div>
        <Link
          to="/settings/connectors"
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          Manage
          <ArrowUpRight className="size-3" />
        </Link>
      </div>

      {hasMultiple ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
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
                  onClick={() => {
                    setSelectedId(match.id);
                    setNotice(null);
                    setToken("");
                  }}
                  className={[
                    "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                    active
                      ? "border-primary/40 bg-primary/[0.06] text-foreground"
                      : "border-border/60 bg-background/40 text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                  ].join(" ")}
                >
                  <McpConnectorLogo
                    logoKey={match.logoKey}
                    name={match.name}
                    className="size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{match.name}</span>
                  {conn?.status === "connected" ? (
                    <Check className="size-3.5 shrink-0 text-emerald-500" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {showCustom && fallbackPresets.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
            Popular services
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {fallbackPresets.map((service) => {
              const conn = connectors.find(
                (c) => c.presetId === service.id || normalize(c.url) === normalize(service.url),
              );
              return (
                <button
                  key={service.id}
                  type="button"
                  onClick={() => {
                    void runConnect({ presetId: service.id }, service.name, `preset:${service.id}`);
                  }}
                  disabled={busy || !canConfigure}
                  className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-2.5 py-2 text-left text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground disabled:opacity-60"
                >
                  <McpConnectorLogo
                    logoKey={service.logoKey}
                    name={service.name}
                    className="size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">
                    {service.name}
                  </span>
                  {conn?.status === "connected" ? (
                    <Check className="size-3.5 shrink-0 text-emerald-500" />
                  ) : pending === `preset:${service.id}` ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="mt-3 mb-1.5 text-[11px] font-medium text-muted-foreground">
            Or connect by URL
          </div>
        </div>
      ) : null}

      <div className="mt-3 flex flex-col gap-2">
        {selectedMatch && selectedConnector?.status === "connected" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 py-1 text-xs text-emerald-600 dark:text-emerald-400">
              <Check className="size-3.5" />
              Connected
              {selectedConnector.toolNames && selectedConnector.toolNames.length > 0
                ? ` · ${selectedConnector.toolNames.length} tools`
                : ""}
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !canConfigure}
              onClick={() => void runDisconnect(selectedConnector)}
            >
              {pending === `remove:${selectedConnector.connectorId}` ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : null}
              Disconnect
            </Button>
          </div>
        ) : selectedMatch ? (
          <div className="flex flex-col gap-2">
            {selectedMatch.authKind === "bearer" || selectedMatch.authKind === "automatic" ? (
              <Input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Access token (if required)"
                className="h-8 text-xs"
                type="password"
                autoComplete="off"
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={busy || !canConfigure}
                onClick={() =>
                  void runConnect(
                    {
                      presetId: selectedMatch.id,
                      ...(token.trim().length > 0 ? { authorizationToken: token.trim() } : {}),
                    },
                    selectedMatch.name,
                    activeTarget,
                  )
                }
              >
                {pending === activeTarget ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PlugZap className="size-3.5" />
                )}
                {selectedConnector?.status === "needs_auth" || selectedConnector?.status === "error"
                  ? "Reconnect"
                  : "Connect"}
              </Button>
              {selectedMatch.authKind === "oauth" || selectedMatch.authKind === "device_code" ? (
                <span className="text-[11px] text-muted-foreground">
                  You’ll finish sign-in in your browser.
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://mcp.example.com/mcp"
              className="h-8 text-xs"
              autoComplete="off"
            />
            <Input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Access token (optional)"
              className="h-8 text-xs"
              type="password"
              autoComplete="off"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={busy || !canConfigure || customUrlCheck.kind !== "valid"}
                onClick={() => {
                  if (customUrlCheck.kind !== "valid") return;
                  void runConnect(
                    {
                      url: customUrlCheck.url,
                      ...(token.trim().length > 0 ? { authorizationToken: token.trim() } : {}),
                    },
                    customUrlCheck.url,
                    "custom",
                  );
                }}
              >
                {pending === "custom" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PlugZap className="size-3.5" />
                )}
                {customConnector ? "Reconnect" : "Connect"}
              </Button>
              {url.length > 0 && customUrlCheck.kind === "invalid" ? (
                <span className="text-[11px] text-destructive">Enter a valid http(s) MCP URL.</span>
              ) : null}
            </div>
          </div>
        )}

        {notice ? (
          <div className="flex items-start gap-1.5 rounded-md bg-destructive/8 px-2 py-1.5 text-[11px] text-destructive">
            <TriangleAlert className="mt-0.5 size-3 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}

        {selectedConnector?.status === "needs_auth" ? (
          <div className="text-[11px] text-muted-foreground">
            Sign-in required. Click Connect to continue.
          </div>
        ) : null}
        {selectedConnector?.status === "connected" &&
        selectedConnector.toolNames &&
        selectedConnector.toolNames.length > 0 ? (
          <div className="text-[11px] text-muted-foreground">
            Tools: {selectedConnector.toolNames.slice(0, 6).join(", ")}
            {selectedConnector.toolNames.length > 6
              ? ` +${selectedConnector.toolNames.length - 6} more`
              : ""}
          </div>
        ) : null}
      </div>

      <div className="mt-3 border-t border-border/50 pt-2 text-[10px] text-muted-foreground/80">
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
    ? r.matches.flatMap((m) => {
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
        )
          return [];
        if (x.kind !== "verified" && x.kind !== "preset" && x.kind !== "custom") return [];
        return [
          {
            id: x.id,
            name: x.name,
            url: x.url,
            description: x.description,
            authKind,
            logoKey: x.logoKey,
            kind: x.kind,
            ...(typeof x.connectorId === "string" ? { connectorId: x.connectorId } : {}),
          },
        ];
      })
    : [];
  const customUrl =
    typeof r.customUrl === "string" ? r.customUrl : r.customUrl === null ? null : null;
  return { query: r.query, matches, customUrl };
}
