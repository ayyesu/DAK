// @effect-diagnostics nodeBuiltinImport:off - The OAuth callback listener needs an ephemeral loopback port, which the Effect HTTP server layer cannot provide on demand.
import { McpConnectorError } from "@dak/contracts";
import type {
  McpConnector,
  McpConnectorConnectInput,
  McpConnectorConnectResult,
  McpConnectorDisconnectInput,
  McpConnectorDisconnectResult,
  McpConnectorGoogleSetupClearInput,
  McpConnectorGoogleSetupSaveInput,
  McpConnectorGoogleSetupStatus,
  McpConnectorOauthClientClearInput,
  McpConnectorOauthClientSaveInput,
  McpConnectorOauthClientStatus,
  McpConnectorStatus,
  McpConnectorsListResult,
  McpGatewayService,
  McpLocalGatewayEnsureInput,
  McpLocalGatewayEnsureResult,
} from "@dak/contracts";
import {
  MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
  MCP_CONNECTOR_MAX_COUNT,
  MCP_CONNECTOR_PRESETS,
  MCP_CONNECTOR_REFRESH_LEEWAY_MS,
  mcpConnectorLoopbackHostname,
  mcpConnectorServerName,
  mcpConnectorSlug,
  normalizeMcpConnectorUrl,
} from "@dak/shared/mcpConnectors";
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodeUtil from "node:util";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as oauth from "./oauth.ts";
import { outboundFetch, type OutboundBlockedReason } from "./outbound.ts";
import * as injection from "./injection.ts";
import * as proxy from "./proxy.ts";

/** Secret-store slot holding the whole connector document. */
const STORE_NAME = "mcp-connectors";

/** Secret-store slot holding the user's Google Workspace OAuth client. */
const GOOGLE_OAUTH_CLIENT_SLOT = "mcp-google-oauth-client";

/** Secret-store slot holding user-registered OAuth clients keyed by preset id. */
const OAUTH_CLIENTS_SLOT = "mcp-oauth-clients";

interface StoredPresetOAuthClient {
  readonly clientId: string;
  readonly clientSecret?: string;
}

type StoredPresetOAuthClients = Readonly<Record<string, StoredPresetOAuthClient>>;

const decodeOauthClientsJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const encodeOauthClientsJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const decodeOauthClients = (bytes: Uint8Array): StoredPresetOAuthClients => {
  try {
    const parsed: unknown = decodeOauthClientsJson(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const clients: Record<string, StoredPresetOAuthClient> = {};
    for (const [presetId, value] of Object.entries(parsed)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
      const record = value as Record<string, unknown>;
      if (typeof record.clientId !== "string" || record.clientId.trim().length === 0) continue;
      clients[presetId] = {
        clientId: record.clientId.trim(),
        ...(typeof record.clientSecret === "string" && record.clientSecret.trim().length > 0
          ? { clientSecret: record.clientSecret.trim() }
          : {}),
      };
    }
    return clients;
  } catch {
    return {};
  }
};

interface StoredGoogleOAuthClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

const decodeGoogleOAuthClientJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const encodeGoogleOAuthClientJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const decodeGoogleOAuthClient = (bytes: Uint8Array): StoredGoogleOAuthClient | undefined => {
  try {
    const parsed: unknown = decodeGoogleOAuthClientJson(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.clientId === "string" &&
      record.clientId.trim().length > 0 &&
      typeof record.clientSecret === "string" &&
      record.clientSecret.trim().length > 0
    ) {
      return { clientId: record.clientId.trim(), clientSecret: record.clientSecret.trim() };
    }
    return undefined;
  } catch {
    return undefined;
  }
};

/**
 * Longest `list` waits for a health pass. A dead host can take the full probe
 * timeout, and a settings page must not hang on it: slower probes finish in the
 * background and the result says `checking` until they do.
 */
const LIST_REFRESH_WAIT = "3 seconds";

/**
 * OAuth client registration and tokens DAK holds for one connector. Lives
 * only in the secret-store document; like the static bearer token it is
 * stripped from every client-facing result.
 */
interface StoredOAuth {
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly authMethod: string;
  readonly tokenEndpoint: string;
  readonly authorizationEndpoint: string;
  readonly redirectUri: string;
  /** Scope the server asked for when DAK registered, reused on every re-sign-in. */
  readonly scope?: string;
  /** Google Web application clients need `access_type=offline` to issue refresh tokens. */
  readonly accessType?: "offline";
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly expiresAtMs?: number;
  readonly pendingState?: string;
  readonly pendingVerifier?: string;
  readonly pendingStartedAtMs?: number;
}

/**
 * A saved connector plus the credentials DAK holds for it: a static runtime
 * bearer token and/or OAuth tokens. Both live only in the secret-store
 * document and are stripped from every client-facing result.
 */
interface StoredConnector extends McpConnector {
  readonly authorizationToken?: string;
  readonly oauth?: StoredOAuth;
}

const toWireConnector = (connector: StoredConnector): McpConnector => {
  const { authorizationToken: _authorizationToken, oauth: _oauth, ...wire } = connector;
  return wire;
};

const OAUTH_PENDING_TTL_MS = 10 * 60_000;

const sanitizeStoredOAuth = (value: unknown, nowMs: number): StoredOAuth | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const str = (field: string): string | undefined =>
    typeof record[field] === "string" && record[field].length > 0 ? record[field] : undefined;
  const clientId = str("clientId");
  const tokenEndpoint = str("tokenEndpoint");
  const authorizationEndpoint = str("authorizationEndpoint");
  const redirectUri = str("redirectUri");
  if (
    clientId === undefined ||
    tokenEndpoint === undefined ||
    authorizationEndpoint === undefined ||
    redirectUri === undefined
  ) {
    return undefined;
  }
  const pendingState = str("pendingState");
  const pendingVerifier = str("pendingVerifier");
  const pendingStartedAtMs =
    typeof record.pendingStartedAtMs === "number" ? record.pendingStartedAtMs : undefined;
  const pendingFresh =
    pendingState !== undefined &&
    pendingVerifier !== undefined &&
    pendingStartedAtMs !== undefined &&
    nowMs - pendingStartedAtMs <= OAUTH_PENDING_TTL_MS;
  const clientSecret = str("clientSecret");
  const scope = str("scope");
  const accessToken = str("accessToken");
  const refreshToken = str("refreshToken");
  return {
    clientId,
    ...(clientSecret === undefined ? {} : { clientSecret }),
    authMethod: str("authMethod") ?? "none",
    tokenEndpoint,
    authorizationEndpoint,
    redirectUri,
    ...(scope === undefined ? {} : { scope }),
    ...(record.accessType === "offline" ? { accessType: "offline" as const } : {}),
    ...(accessToken === undefined ? {} : { accessToken }),
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(typeof record.expiresAtMs === "number" ? { expiresAtMs: record.expiresAtMs } : {}),
    ...(pendingFresh ? { pendingState, pendingVerifier, pendingStartedAtMs } : {}),
  };
};

interface ConnectorsState {
  readonly connectors: readonly StoredConnector[];
  /** When statuses were last probed; 0 forces one probe on first read. */
  readonly lastProbeAt: number;
}

export interface ConnectorForwardInput {
  readonly connectorId: string;
  readonly method: "POST" | "DELETE";
  /** Whitelisted provider headers; the route strips everything else. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
}

export type ConnectorForwardResult =
  | {
      readonly kind: "pass";
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: Uint8Array;
    }
  /** A JSON-RPC error the provider should see instead of an HTTP failure. */
  | {
      readonly kind: "json-error";
      readonly id: unknown;
      readonly code: number;
      readonly message: string;
    };

export interface McpConnectorsShape {
  readonly list: Effect.Effect<McpConnectorsListResult>;
  readonly connect: (
    input: McpConnectorConnectInput,
  ) => Effect.Effect<McpConnectorConnectResult, McpConnectorError>;
  readonly disconnect: (
    input: McpConnectorDisconnectInput,
  ) => Effect.Effect<McpConnectorDisconnectResult, McpConnectorError>;
  readonly googleSetupSave: (
    input: McpConnectorGoogleSetupSaveInput,
  ) => Effect.Effect<McpConnectorGoogleSetupStatus, McpConnectorError>;
  readonly googleSetupClear: (
    input: McpConnectorGoogleSetupClearInput,
  ) => Effect.Effect<McpConnectorGoogleSetupStatus>;
  readonly oauthClientSave: (
    input: McpConnectorOauthClientSaveInput,
  ) => Effect.Effect<McpConnectorOauthClientStatus, McpConnectorError>;
  readonly oauthClientClear: (
    input: McpConnectorOauthClientClearInput,
  ) => Effect.Effect<McpConnectorOauthClientStatus, McpConnectorError>;
  readonly forward: (
    input: ConnectorForwardInput,
  ) => Effect.Effect<ConnectorForwardResult, McpConnectorError>;
  readonly ensureLocalGateway: (
    input: McpLocalGatewayEnsureInput,
  ) => Effect.Effect<McpLocalGatewayEnsureResult>;
}

export class McpConnectors extends Context.Service<McpConnectors, McpConnectorsShape>()(
  "dak/mcpConnectors/McpConnectors",
) {}

const isStoredConnector = (value: unknown): value is McpConnector => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.connectorId === "string" &&
    candidate.connectorId.length > 0 &&
    (candidate.presetId === null || typeof candidate.presetId === "string") &&
    typeof candidate.name === "string" &&
    candidate.name.length > 0 &&
    typeof candidate.serverName === "string" &&
    candidate.serverName.length > 0 &&
    (candidate.transport === "remote-http" || candidate.transport === "local-http") &&
    typeof candidate.url === "string" &&
    candidate.url.length > 0 &&
    typeof candidate.origin === "string" &&
    candidate.origin.length > 0 &&
    (candidate.auth === "none" || candidate.auth === "oauth") &&
    (candidate.status === "connected" ||
      candidate.status === "unreachable" ||
      candidate.status === "needs-sign-in") &&
    typeof candidate.createdAt === "string" &&
    typeof candidate.updatedAt === "string"
  );
};

/**
 * Reads only what this build understands. An entry written by a newer server
 * that fails validation is dropped rather than persisted back malformed; a
 * wholly unreadable document starts empty instead of failing startup.
 */
const MAX_AUTHORIZATION_TOKEN_LENGTH = 4096;

const decodeDocument = (bytes: Uint8Array, nowMs: number): readonly StoredConnector[] => {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null) return [];
    const connectors = (parsed as { connectors?: unknown }).connectors;
    if (!Array.isArray(connectors)) return [];
    return connectors.filter(isStoredConnector).map((connector) => {
      const record = connector as unknown as Record<string, unknown>;
      const token = record.authorizationToken;
      const oauthState = sanitizeStoredOAuth(record.oauth, nowMs);
      return {
        ...connector,
        ...(typeof token === "string" &&
        token.trim().length > 0 &&
        token.length <= MAX_AUTHORIZATION_TOKEN_LENGTH
          ? { authorizationToken: token.trim() }
          : {}),
        ...(oauthState === undefined ? {} : { oauth: oauthState }),
      };
    });
  } catch {
    return [];
  }
};

const encodeDocument = (connectors: readonly StoredConnector[]): Uint8Array =>
  new TextEncoder().encode(JSON.stringify({ version: 1, connectors }));

const gatewayRecordString = (
  record: Record<string, unknown>,
  ...fields: string[]
): string | undefined => {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
};

/**
 * Reads a gateway's execution-discovery payload tolerantly: field names vary
 * by deployment, so only service identity and a connected marker are used.
 * Entries without a service id are skipped; a connected entry wins a tie.
 */
const decodeGatewayJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** Container DAK manages for a one-click local services gateway. */
const LOCAL_GATEWAY_CONTAINER_NAME = "dak-open-connector";
export const LOCAL_GATEWAY_IMAGE = "ghcr.io/oomol-lab/open-connector:latest";
const LOCAL_GATEWAY_ENDPOINT_URL = "http://127.0.0.1:3000/mcp";

export function localGatewayHealthUrl(endpointUrl: string): string {
  return `${new URL(endpointUrl).origin}/health`;
}

/** Loopback-only Docker run args; the gateway is never LAN-exposed by DAK. */
export function localGatewayDockerRunArgs(env: {
  readonly encryptionKey: string;
  readonly runtimeToken: string;
}): ReadonlyArray<string> {
  return [
    "run",
    "-d",
    "--name",
    LOCAL_GATEWAY_CONTAINER_NAME,
    "-p",
    "127.0.0.1:3000:3000",
    "-v",
    "dak-open-connector-data:/app/data",
    "-e",
    `OOMOL_CONNECT_ENCRYPTION_KEY=${env.encryptionKey}`,
    "-e",
    `OOMOL_CONNECT_RUNTIME_TOKEN=${env.runtimeToken}`,
    "-e",
    "OOMOL_CONNECT_ORIGIN=http://localhost:3000",
    LOCAL_GATEWAY_IMAGE,
  ];
}

const firstLine = (value: string): string =>
  value.split(/\r?\n/u)[0]?.trim().slice(0, 300) || "unknown error";

/** First quick-tunnel URL in cloudflared output, when it has printed one. */
export function parseCloudflareTunnelUrl(output: string): string | null {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/iu.exec(output);
  return match?.[0] ?? null;
}

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

export function parseGatewayServices(value: unknown): ReadonlyArray<McpGatewayService> {
  const candidates: Array<unknown> = [];
  const collect = (candidate: unknown): void => {
    if (Array.isArray(candidate)) candidates.push(...candidate);
  };
  collect(value);
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    collect(record.apps);
    collect(record.items);
    collect(record.connections);
    collect(record.services);
    const data = record.data;
    if (typeof data === "object" && data !== null) {
      const dataRecord = data as Record<string, unknown>;
      collect(data);
      collect(dataRecord.apps);
      collect(dataRecord.items);
      collect(dataRecord.connections);
      collect(dataRecord.services);
    }
  }
  const byId = new Map<string, McpGatewayService>();
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    const serviceId = gatewayRecordString(
      record,
      "service",
      "serviceId",
      "id",
      "appId",
      "provider",
    );
    if (serviceId === undefined) continue;
    const status = gatewayRecordString(record, "status", "state")?.toLowerCase();
    const connected =
      record.connected === true ||
      record.authorized === true ||
      status === "connected" ||
      status === "active" ||
      status === "ready";
    const entry: McpGatewayService = {
      serviceId,
      name: gatewayRecordString(record, "name", "displayName", "label") ?? serviceId,
      connected,
    };
    const key = serviceId.toLowerCase();
    const existing = byId.get(key);
    if (existing === undefined || (connected && !existing.connected)) byId.set(key, entry);
  }
  return [...byId.values()];
}

const probeStatus = (outcome: proxy.ProbeOutcome): McpConnectorStatus =>
  outcome.kind === "open"
    ? "connected"
    : outcome.kind === "needs-sign-in"
      ? "needs-sign-in"
      : "unreachable";

/**
 * Some OAuth MCP servers (notably Google Workspace) answer `initialize` and
 * `tools/list` openly and only reject `tools/call` without a token. A 200 probe
 * therefore proves reachability, not sign-in; without credentials an OAuth
 * connector must stay held back from provider sessions.
 */
const statusForOutcome = (
  auth: McpConnector["auth"],
  token: string | undefined,
  outcome: proxy.ProbeOutcome,
): McpConnectorStatus =>
  auth === "oauth" && token === undefined ? "needs-sign-in" : probeStatus(outcome);

/**
 * Presets whose authorization server has no dynamic client registration can use
 * a pre-registered client from the environment:
 * `DAK_MCP_OAUTH_CLIENT_ID_<PRESET_ID>`, plus optional `_SECRET` and `_SCOPE`.
 * The client ID and scope are public; the secret stays on the server only.
 */
const PRESET_OAUTH_SCOPES: Readonly<Record<string, string>> = {
  "google-gmail":
    "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic",
  "google-drive":
    "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
  "google-docs":
    "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/documents",
  "google-sheets": "https://www.googleapis.com/auth/spreadsheets",
  "google-slides":
    "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/presentations",
  "google-calendar":
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
  "google-chat":
    "https://www.googleapis.com/auth/chat.spaces.readonly https://www.googleapis.com/auth/chat.messages.readonly https://www.googleapis.com/auth/chat.messages.create",
  "google-tasks": "https://www.googleapis.com/auth/tasks",
  "google-contacts":
    "https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/contacts.readonly",
};

/**
 * Presets whose MCP endpoint publishes no protected-resource metadata and no
 * `resource_metadata` challenge, so discovery needs their known issuer.
 * Atlassian's authorization server is stable and documented.
 */
const PRESET_AUTHORIZATION_SERVER_HINTS: Readonly<Record<string, string>> = {
  atlassian: "https://auth.atlassian.com",
};

const presetEnvKey = (presetId: string) => presetId.toUpperCase().replaceAll(/[^A-Z0-9]/g, "_");

/** Per-preset authorization-server metadata URL override (Claude Code's `authServerMetadataUrl`). */
const oauthMetadataUrlOverrideFor = (
  presetId: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined => {
  if (presetId === null) return undefined;
  const value = env[`DAK_MCP_OAUTH_METADATA_URL_${presetEnvKey(presetId)}`]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
};

/**
 * Hosted Client ID Metadata Document URL (SEP-991 CIMD), per preset or global.
 * Used only when the authorization server advertises CIMD support; the document
 * is the `client_id` and must list DAK's callback redirect URI.
 */
const oauthClientMetadataUrlFor = (
  presetId: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined => {
  const candidates = [
    presetId === null
      ? undefined
      : env[`DAK_MCP_OAUTH_CLIENT_METADATA_URL_${presetEnvKey(presetId)}`],
    env.DAK_MCP_OAUTH_CLIENT_METADATA_URL,
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value === undefined || value.length === 0) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && url.pathname.length > 1) return value;
    } catch {
      // Invalid candidate: keep looking rather than failing sign-in setup.
    }
  }
  return undefined;
};

const staticOAuthClientFor = (
  presetId: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
) => {
  if (presetId === null) return undefined;
  const key = presetEnvKey(presetId);
  const clientId = env[`DAK_MCP_OAUTH_CLIENT_ID_${key}`]?.trim();
  if (clientId === undefined || clientId.length === 0) return undefined;
  const clientSecret = env[`DAK_MCP_OAUTH_CLIENT_SECRET_${key}`]?.trim();
  const scope = env[`DAK_MCP_OAUTH_SCOPE_${key}`]?.trim() ?? PRESET_OAUTH_SCOPES[presetId];
  return {
    clientId,
    ...(clientSecret === undefined || clientSecret.length === 0 ? {} : { clientSecret }),
    ...(scope === undefined || scope.length === 0 ? {} : { scope }),
  };
};

const displayNameFor = (
  input: McpConnectorConnectInput,
  presetName: string | undefined,
  url: string,
): string => {
  const trimmed = input.name?.trim();
  if (trimmed !== undefined && trimmed.length > 0) return trimmed;
  if (presetName !== undefined && presetName.length > 0) return presetName;
  try {
    return new URL(url).hostname;
  } catch {
    return "MCP server";
  }
};

/**
 * Connectors a provider session should be wired to. An unreachable server stays
 * in: the outage may be brief, and the next proxied call that succeeds marks it
 * connected again, whereas dropping it would hold it out of every new session
 * until someone opened settings. Only a connector that needs a sign-in is held
 * back, because nothing the provider does can fix that.
 */
function injectionEntries(connectors: readonly StoredConnector[]): injection.ConnectedConnector[] {
  return connectors
    .filter((connector) => connector.status !== "needs-sign-in")
    .map((connector) => ({
      connectorId: connector.connectorId,
      serverName: connector.serverName,
    }));
}

function blockedMessage(
  name: string,
  reason: OutboundBlockedReason,
  detail: string | undefined,
): string {
  switch (reason) {
    case "timeout":
      return `${name} did not answer within the time limit.`;
    case "network":
      return detail === undefined
        ? `${name} could not be reached.`
        : `${name} could not be reached: ${detail}.`;
    case "local-address":
    case "redirect":
    case "invalid-url":
      return `${name}'s server address was refused.`;
    case "response-too-large":
      return `${name}'s response was too large.`;
  }
}
export const make: Effect.Effect<
  McpConnectorsShape,
  never,
  ServerSecretStore.ServerSecretStore | HttpClient.HttpClient | Crypto.Crypto | Scope.Scope
> = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const crypto = yield* Crypto.Crypto;
  const httpClient = yield* HttpClient.HttpClient;
  const scope = yield* Effect.scope;
  // All service methods are pure bookkeeping; probes run on the shared client.
  const probe = (url: string, authorizationToken?: string) =>
    proxy
      .probe(url, authorizationToken)
      .pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
  const forwardViaClient = (input: proxy.ForwardRequest) =>
    proxy.forward(input).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));

  /**
   * RFC 9728/AS metadata discovery for a custom URL. A public server without
   * OAuth metadata fails discovery and yields false; an OAuth-protected server
   * whose anonymous initialize still succeeds (Google-style) yields true so the
   * connect flow can require sign-in instead of saving a false "connected" row.
   */
  const customServerAdvertisesOAuth = (url: string) =>
    oauth.discoverAuthorizationServer(url, undefined, undefined).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.option,
      Effect.map((discovery) => Option.isSome(discovery)),
    );

  const storedNowMs = yield* Clock.currentTimeMillis;
  const stored = yield* secrets.get(STORE_NAME).pipe(
    Effect.map(
      Option.match({
        onSome: (bytes) => decodeDocument(bytes, storedNowMs),
        onNone: () => [] as readonly StoredConnector[],
      }),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("Failed to read stored MCP connectors; starting empty", { cause }).pipe(
        Effect.as([] as readonly StoredConnector[]),
      ),
    ),
  );

  const readGoogleOAuthClient = (): Effect.Effect<StoredGoogleOAuthClient | undefined> =>
    Effect.gen(function* () {
      const bytes = yield* secrets.get(GOOGLE_OAUTH_CLIENT_SLOT);
      return Option.match(bytes, {
        onSome: decodeGoogleOAuthClient,
        onNone: () => undefined as StoredGoogleOAuthClient | undefined,
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to read Google OAuth client; starting unconfigured", {
          cause,
        }).pipe(Effect.as(undefined as StoredGoogleOAuthClient | undefined)),
      ),
    );

  const readOauthClients = (): Effect.Effect<StoredPresetOAuthClients> =>
    Effect.gen(function* () {
      const bytes = yield* secrets.get(OAUTH_CLIENTS_SLOT);
      return Option.match(bytes, {
        onSome: decodeOauthClients,
        onNone: () => ({}) as StoredPresetOAuthClients,
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to read stored OAuth clients; starting empty", { cause }).pipe(
          Effect.as({} as StoredPresetOAuthClients),
        ),
      ),
    );

  const persistOauthClients = (clients: StoredPresetOAuthClients) =>
    secrets.set(OAUTH_CLIENTS_SLOT, new TextEncoder().encode(encodeOauthClientsJson(clients))).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to persist OAuth clients", { cause }).pipe(
          Effect.andThen(
            Effect.fail(
              new McpConnectorError({
                reason: "invalid-input",
                detail: "The OAuth client could not be saved.",
              }),
            ),
          ),
        ),
      ),
    );

  const stateRef = yield* SynchronizedRef.make<ConnectorsState>({
    connectors: stored,
    lastProbeAt: 0,
  });
  const refreshInFlight = yield* Ref.make(false);
  const oauthRefreshInFlight = yield* Ref.make(
    new Map<string, Deferred.Deferred<Option.Option<string>>>(),
  );
  injection.setConnectedConnectors(injectionEntries(stored));

  /** Persists under the ref's semaphore; a disk failure keeps memory authoritative. */
  const persist = (connectors: readonly StoredConnector[]) =>
    secrets
      .set(STORE_NAME, encodeDocument(connectors))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Failed to persist MCP connectors", { cause }),
        ),
      );

  /**
   * Runs a pure list transition under the ref's semaphore, persisting and
   * re-syncing injection only when the list actually changed.
   */
  const commit = <A>(
    transition: (
      connectors: readonly StoredConnector[],
    ) => readonly [A, readonly StoredConnector[]],
  ): Effect.Effect<A> =>
    SynchronizedRef.modifyEffect(stateRef, (state) =>
      Effect.gen(function* () {
        const [result, connectors] = transition(state.connectors);
        if (connectors !== state.connectors) {
          yield* persist(connectors);
          injection.setConnectedConnectors(injectionEntries(connectors));
        }
        return [result, { ...state, connectors }] as const;
      }),
    );

  const updateStatus = (connectorId: string, status: McpConnectorStatus): Effect.Effect<void> =>
    Effect.gen(function* () {
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      yield* commit((connectors) => {
        const index = connectors.findIndex((connector) => connector.connectorId === connectorId);
        const previous = connectors[index];
        if (index === -1 || previous === undefined || previous.status === status) {
          return [undefined, connectors] as const;
        }
        const next = [...connectors];
        next[index] = { ...previous, status, updatedAt };
        return [undefined, next as readonly StoredConnector[]] as const;
      });
    });

  const oauthClientOf = (stored: StoredOAuth) => ({
    clientId: stored.clientId,
    authMethod: stored.authMethod,
    ...(stored.clientSecret === undefined ? {} : { clientSecret: stored.clientSecret }),
  });

  const refreshStoredOAuthOnce = (connector: StoredConnector, force = false) =>
    Effect.gen(function* () {
      const stored = connector.oauth;
      if (stored?.refreshToken === undefined) return Option.none<string>();
      const nowMs = yield* Clock.currentTimeMillis;
      if (
        !force &&
        stored.accessToken !== undefined &&
        (stored.expiresAtMs === undefined || stored.expiresAtMs > nowMs + 30_000)
      ) {
        return Option.some(stored.accessToken);
      }
      const tokens = yield* oauth
        .refreshOAuthToken({
          tokenEndpoint: stored.tokenEndpoint,
          client: oauthClientOf(stored),
          refreshToken: stored.refreshToken,
          resource: connector.url,
          nowMs,
        })
        .pipe(Effect.provideService(HttpClient.HttpClient, httpClient), Effect.option);
      if (Option.isNone(tokens)) return Option.none<string>();
      yield* commit(
        (connectors) =>
          [
            undefined,
            connectors.map((candidate) => {
              if (
                candidate.connectorId !== connector.connectorId ||
                candidate.oauth === undefined
              ) {
                return candidate;
              }
              const {
                accessToken: _oldAccess,
                refreshToken: _oldRefresh,
                expiresAtMs: _oldExpiry,
                ...rest
              } = candidate.oauth;
              return {
                ...candidate,
                oauth: {
                  ...rest,
                  accessToken: tokens.value.accessToken,
                  ...(tokens.value.refreshToken === undefined
                    ? {}
                    : { refreshToken: tokens.value.refreshToken }),
                  ...(tokens.value.expiresAtMs === undefined
                    ? {}
                    : { expiresAtMs: tokens.value.expiresAtMs }),
                },
              };
            }),
          ] as const,
      );
      return Option.some(tokens.value.accessToken);
    });

  /**
   * Single-flight wrapper around the refresh: concurrent callers for one
   * connector share one token-endpoint call, so a rotating refresh token is
   * never presented twice (reuse detection may read that as theft and revoke
   * the whole token family).
   */
  const refreshStoredOAuth = (connector: StoredConnector, force = false) =>
    Effect.gen(function* () {
      let current = connector;
      let mustForce = force;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const stored = current.oauth;
        if (stored?.refreshToken === undefined) return Option.none<string>();
        if (!mustForce && stored.accessToken !== undefined) {
          const nowMs = yield* Clock.currentTimeMillis;
          if (stored.expiresAtMs === undefined || stored.expiresAtMs > nowMs + 30_000) {
            return Option.some(stored.accessToken);
          }
        }
        const deferred = yield* Deferred.make<Option.Option<string>>();
        const existing = yield* Ref.modify(oauthRefreshInFlight, (inFlight) => {
          const claimed = inFlight.get(current.connectorId);
          if (claimed !== undefined) return [claimed, inFlight] as const;
          return [undefined, new Map(inFlight).set(current.connectorId, deferred)] as const;
        });
        if (existing !== undefined) {
          const joined = yield* Deferred.await(existing);
          if (!force) return joined;
          const fresh = (yield* SynchronizedRef.get(stateRef)).connectors.find(
            (candidate) => candidate.connectorId === current.connectorId,
          );
          if (
            fresh?.oauth?.accessToken === undefined ||
            fresh.oauth.accessToken !== Option.getOrUndefined(joined)
          ) {
            return joined;
          }
          const nowMs = yield* Clock.currentTimeMillis;
          if (fresh.oauth.expiresAtMs !== undefined && fresh.oauth.expiresAtMs > nowMs + 30_000) {
            return joined;
          }
          current = fresh;
          mustForce = true;
          continue;
        }
        const settled = yield* refreshStoredOAuthOnce(current, mustForce).pipe(Effect.option);
        const result = Option.getOrElse(settled, () => Option.none<string>());
        yield* Deferred.succeed(deferred, result).pipe(Effect.ignore);
        yield* Ref.update(oauthRefreshInFlight, (inFlight) => {
          const next = new Map(inFlight);
          if (next.get(current.connectorId) === deferred) next.delete(current.connectorId);
          return next;
        });
        return result;
      }
      return Option.none<string>();
    });

  /** The credential DAK sends for this connector right now, refreshing if needed. */
  const effectiveAccessToken = (connector: StoredConnector) =>
    Effect.gen(function* () {
      const stored = connector.oauth;
      if (stored?.accessToken !== undefined) {
        const nowMs = yield* Clock.currentTimeMillis;
        const expired = stored.expiresAtMs !== undefined && stored.expiresAtMs <= nowMs + 30_000;
        if (!expired) return Option.some(stored.accessToken);
      }
      if (stored?.refreshToken !== undefined) {
        const refreshed = yield* refreshStoredOAuth(connector);
        if (Option.isSome(refreshed)) return refreshed;
      }
      return connector.authorizationToken === undefined
        ? Option.none<string>()
        : Option.some(connector.authorizationToken);
    });

  /**
   * Probe, and when the answer is "needs sign-in" but a refresh token is
   * stored, force one refresh and probe again before believing it. This
   * covers access tokens the server rejected early (unknown expiry, revoked
   * early) where the cached-token path would otherwise strand the connector
   * in needs-sign-in with a perfectly good refresh token in hand.
   */
  const probeWithForcedRefresh = (connector: StoredConnector, token: string | undefined) =>
    Effect.gen(function* () {
      let outcome = yield* probe(connector.url, token);
      if (outcome.kind === "needs-sign-in" && connector.oauth?.refreshToken !== undefined) {
        const refreshed = Option.getOrUndefined(yield* refreshStoredOAuth(connector, true));
        if (refreshed !== undefined && refreshed !== token) {
          outcome = yield* probe(connector.url, refreshed);
        }
      }
      return outcome;
    });

  const escapeHtml = (value: string): string =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const handleOAuthCallback = async (
    request: NodeHttp.IncomingMessage,
    response: NodeHttp.ServerResponse,
  ): Promise<void> => {
    const reply = (status: number, title: string, body: string): void => {
      response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      response.end(
        `<!doctype html><title>${title}</title><body style="font-family:system-ui;padding:2rem"><h1>${title}</h1><p>${body}</p></body>`,
      );
    };
    let pendingConnectorId: string | undefined;
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/mcp-connectors/oauth/callback") {
        reply(404, "Not found", "This address only handles connector sign-in callbacks.");
        return;
      }
      const code = url.searchParams.get("code");
      const stateParam = url.searchParams.get("state");
      const snapshot = await Effect.runPromise(SynchronizedRef.get(stateRef));
      const connector =
        stateParam === null
          ? undefined
          : snapshot.connectors.find(
              (candidate) =>
                candidate.oauth?.pendingState !== undefined &&
                candidate.oauth.pendingState === stateParam,
            );
      if (connector?.oauth?.pendingVerifier === undefined || connector.oauth === undefined) {
        reply(
          400,
          "This sign-in link is no longer valid",
          "Start the connection again from DAK Settings.",
        );
        return;
      }
      const stored = connector.oauth;
      pendingConnectorId = connector.connectorId;
      if (stored.pendingVerifier === undefined) {
        reply(
          400,
          "This sign-in link is no longer valid",
          "Start the connection again from DAK Settings.",
        );
        return;
      }
      const clearPending = Effect.gen(function* () {
        const updatedAt = DateTime.formatIso(yield* DateTime.now);
        yield* commit(
          (connectors) =>
            [
              undefined,
              connectors.map((candidate) => {
                if (
                  candidate.connectorId !== connector.connectorId ||
                  candidate.oauth === undefined
                ) {
                  return candidate;
                }
                const {
                  pendingState: _s,
                  pendingVerifier: _v,
                  pendingStartedAtMs: _t,
                  ...rest
                } = candidate.oauth;
                return { ...candidate, oauth: rest, updatedAt };
              }),
            ] as const,
        );
      });
      if (stored.pendingStartedAtMs !== undefined) {
        const callbackNowMs = await Effect.runPromise(Clock.currentTimeMillis);
        // The callback runs on a bare runtime while the flow was stamped by
        // the service runtime's Clock; only a real-epoch stamp has a
        // meaningful age (epoch-starting clocks, e.g. test clocks, do not).
        if (
          stored.pendingStartedAtMs > 1_000_000_000_000 &&
          callbackNowMs - stored.pendingStartedAtMs > OAUTH_PENDING_TTL_MS
        ) {
          await Effect.runPromise(clearPending);
          reply(
            400,
            "This sign-in link is no longer valid",
            "Start the connection again from DAK Settings.",
          );
          return;
        }
      }
      if (code === null) {
        await Effect.runPromise(clearPending);
        reply(400, "Sign-in was cancelled", "You can try connecting again from DAK Settings.");
        return;
      }
      const nowMs = await Effect.runPromise(Clock.currentTimeMillis);
      const tokens = await Effect.runPromise(
        oauth
          .exchangeAuthorizationCode({
            tokenEndpoint: stored.tokenEndpoint,
            client: oauthClientOf(stored),
            code,
            codeVerifier: stored.pendingVerifier,
            redirectUri: stored.redirectUri,
            resource: connector.url,
            nowMs,
          })
          .pipe(Effect.provideService(HttpClient.HttpClient, httpClient)),
      );
      await Effect.runPromise(
        Effect.gen(function* () {
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          yield* commit(
            (connectors) =>
              [
                undefined,
                connectors.map((candidate) => {
                  if (
                    candidate.connectorId !== connector.connectorId ||
                    candidate.oauth === undefined
                  ) {
                    return candidate;
                  }
                  const {
                    pendingState: _ps,
                    pendingVerifier: _pv,
                    pendingStartedAtMs: _pt,
                    accessToken: _oldAccess,
                    refreshToken: _oldRefresh,
                    expiresAtMs: _oldExpiry,
                    ...rest
                  } = candidate.oauth;
                  return {
                    ...candidate,
                    oauth: {
                      ...rest,
                      accessToken: tokens.accessToken,
                      ...(tokens.refreshToken === undefined
                        ? {}
                        : { refreshToken: tokens.refreshToken }),
                      ...(tokens.expiresAtMs === undefined
                        ? {}
                        : { expiresAtMs: tokens.expiresAtMs }),
                    },
                    updatedAt,
                  };
                }),
              ] as const,
          );
        }),
      );
      const outcome = await Effect.runPromise(probe(connector.url, tokens.accessToken));
      await Effect.runPromise(updateStatus(connector.connectorId, probeStatus(outcome)));
      reply(
        200,
        `${escapeHtml(connector.name)} connected`,
        "You can close this tab and return to DAK. New agent sessions will receive its tools.",
      );
    } catch {
      if (pendingConnectorId !== undefined) {
        const targetId = pendingConnectorId;
        await Effect.runPromise(
          commit(
            (connectors) =>
              [
                undefined,
                connectors.map((candidate) => {
                  if (candidate.connectorId !== targetId || candidate.oauth === undefined) {
                    return candidate;
                  }
                  const {
                    pendingState: _s,
                    pendingVerifier: _v,
                    pendingStartedAtMs: _t,
                    ...rest
                  } = candidate.oauth;
                  return { ...candidate, oauth: rest };
                }),
              ] as const,
          ).pipe(Effect.ignore),
        ).catch(() => undefined);
      }
      reply(
        500,
        "Sign-in could not be finished",
        "Return to DAK Settings and try connecting again.",
      );
    }
  };

  // A fixed loopback port can be registered verbatim by providers whose
  // OAuth client setup does not allow dynamic ports (e.g. Google Workspace).
  const configuredCallbackPort = () => {
    const parsed = Number.parseInt(process.env.DAK_MCP_OAUTH_CALLBACK_PORT ?? "", 10);
    return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 0;
  };

  let callbackServerState: { readonly redirectUri: string } | null = null;
  let callbackHttpServer: NodeHttp.Server | null = null;
  const ensureCallbackServer = Effect.gen(function* () {
    if (callbackServerState !== null) return callbackServerState;
    const server = NodeHttp.createServer((request, response) => {
      void handleOAuthCallback(request, response);
    });
    const port = configuredCallbackPort();
    yield* Effect.tryPromise({
      try: () =>
        new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, "127.0.0.1", () => resolve());
        }),
      catch: () => "callback-listen-failed" as const,
    }).pipe(
      Effect.catch(() =>
        Effect.fail(
          new oauth.McpConnectorOAuthError({ detail: "callback server could not start" }),
        ),
      ),
    );
    const address = server.address();
    if (address === null || typeof address === "string") {
      server.close();
      return yield* Effect.fail(
        new oauth.McpConnectorOAuthError({ detail: "callback server could not start" }),
      );
    }
    callbackHttpServer = server;
    callbackServerState = {
      redirectUri: `http://127.0.0.1:${address.port}/mcp-connectors/oauth/callback`,
    };
    return callbackServerState;
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (callbackHttpServer?.listening) callbackHttpServer.close();
    }),
  );

  const startOAuthFlow = (input: {
    readonly url: string;
    readonly displayName: string;
    readonly presetId: string | null;
    readonly existing?: StoredConnector;
    /** Pre-registered OAuth client for a custom server without dynamic registration. */
    readonly client?: { readonly clientId: string; readonly clientSecret?: string };
    /** Logo detected from the server's initialize result, saved on the new row. */
    readonly logoUrl?: string;
  }) =>
    Effect.gen(function* () {
      const callback = yield* ensureCallbackServer;
      const existingOAuth = input.existing?.oauth;
      if (
        existingOAuth?.pendingState !== undefined &&
        existingOAuth.pendingVerifier !== undefined &&
        existingOAuth.pendingStartedAtMs !== undefined &&
        existingOAuth.redirectUri === callback.redirectUri &&
        input.existing !== undefined
      ) {
        const nowMs = yield* Clock.currentTimeMillis;
        if (nowMs - existingOAuth.pendingStartedAtMs <= OAUTH_PENDING_TTL_MS) {
          const current = (yield* SynchronizedRef.get(stateRef)).connectors.find(
            (candidate) => candidate.connectorId === input.existing?.connectorId,
          );
          if (current?.oauth?.pendingState === existingOAuth.pendingState) {
            const digest = yield* crypto
              .digest("SHA-256", new TextEncoder().encode(existingOAuth.pendingVerifier))
              .pipe(Effect.orDie);
            const authorizationUrl = oauth.buildAuthorizationUrl({
              discovery: {
                authorizationEndpoint: existingOAuth.authorizationEndpoint,
                tokenEndpoint: existingOAuth.tokenEndpoint,
              },
              clientId: existingOAuth.clientId,
              redirectUri: callback.redirectUri,
              state: existingOAuth.pendingState,
              codeChallenge: Buffer.from(digest).toString("base64url"),
              resource: input.url,
              ...(existingOAuth.scope === undefined ? {} : { scope: existingOAuth.scope }),
              ...(existingOAuth.accessType === undefined
                ? {}
                : { accessType: existingOAuth.accessType }),
            });
            return { connector: toWireConnector(current), authorizationUrl };
          }
        }
      }
      let base: StoredOAuth;
      if (
        existingOAuth !== undefined &&
        existingOAuth.redirectUri === callback.redirectUri &&
        existingOAuth.clientId.length > 0
      ) {
        base = existingOAuth;
      } else {
        const setup = yield* Effect.gen(function* () {
          const discovery = yield* oauth
            .discoverAuthorizationServer(
              input.url,
              input.presetId === null
                ? undefined
                : PRESET_AUTHORIZATION_SERVER_HINTS[input.presetId],
              oauthMetadataUrlOverrideFor(input.presetId),
            )
            .pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
          const envClient = staticOAuthClientFor(input.presetId);
          const isGoogle = input.presetId?.startsWith("google-") ?? false;
          const storedGoogleClient = isGoogle ? yield* readGoogleOAuthClient() : undefined;
          const storedPresetClient =
            input.presetId === null ? undefined : (yield* readOauthClients())[input.presetId];
          const staticClient =
            input.client !== undefined
              ? {
                  clientId: input.client.clientId,
                  ...(input.client.clientSecret === undefined
                    ? {}
                    : { clientSecret: input.client.clientSecret }),
                }
              : storedPresetClient !== undefined
                ? {
                    clientId: storedPresetClient.clientId,
                    ...(storedPresetClient.clientSecret === undefined
                      ? {}
                      : { clientSecret: storedPresetClient.clientSecret }),
                    scope:
                      input.presetId === null ? undefined : PRESET_OAUTH_SCOPES[input.presetId],
                  }
                : storedGoogleClient === undefined
                  ? envClient
                  : { ...envClient, ...storedGoogleClient };
          const clientMetadataUrl =
            staticClient === undefined && discovery.clientIdMetadataDocumentSupported === true
              ? oauthClientMetadataUrlFor(input.presetId)
              : undefined;
          const registration =
            staticClient !== undefined
              ? {
                  clientId: staticClient.clientId,
                  ...(staticClient.clientSecret === undefined
                    ? {}
                    : { clientSecret: staticClient.clientSecret }),
                  authMethod:
                    staticClient.clientSecret === undefined
                      ? oauth.pickTokenEndpointAuthMethod(discovery.tokenEndpointAuthMethods)
                      : discovery.tokenEndpointAuthMethods?.includes("client_secret_basic") ===
                            false &&
                          discovery.tokenEndpointAuthMethods?.includes("client_secret_post")
                        ? "client_secret_post"
                        : "client_secret_basic",
                }
              : clientMetadataUrl !== undefined
                ? { clientId: clientMetadataUrl, authMethod: "none" }
                : yield* oauth
                    .registerOAuthClient(discovery, callback.redirectUri)
                    .pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
          return { discovery, staticClient, registration, isGoogle };
        }).pipe(
          Effect.catchTags({
            McpConnectorOAuthError: (error) =>
              Effect.fail(
                new oauth.McpConnectorOAuthError({
                  detail: `${error.detail}. Register an OAuth app with redirect URI ${callback.redirectUri}${
                    input.presetId === null
                      ? " at the provider"
                      : ` and save its client ID in Settings → Connectors (or set DAK_MCP_OAUTH_CLIENT_ID_${presetEnvKey(input.presetId)} plus its secret as DAK_MCP_OAUTH_CLIENT_SECRET_*, then restart DAK)`
                  }, or host a client-metadata document (CIMD) listing that redirect URI and set DAK_MCP_OAUTH_CLIENT_METADATA_URL.`,
                }),
              ),
          }),
        );
        const { discovery, staticClient, registration, isGoogle } = setup;
        const scope = staticClient?.scope ?? discovery.scope;
        base = {
          clientId: registration.clientId,
          ...(registration.clientSecret === undefined
            ? {}
            : { clientSecret: registration.clientSecret }),
          authMethod: registration.authMethod,
          tokenEndpoint: discovery.tokenEndpoint,
          authorizationEndpoint: discovery.authorizationEndpoint,
          redirectUri: callback.redirectUri,
          ...(scope === undefined ? {} : { scope }),
          ...(staticClient !== undefined && isGoogle ? { accessType: "offline" as const } : {}),
        };
      }
      const randomToken = Effect.gen(function* () {
        const first = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
        const second = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
        return `${first.replaceAll("-", "")}${second.replaceAll("-", "")}`;
      });
      const verifier = yield* randomToken;
      const digest = yield* crypto
        .digest("SHA-256", new TextEncoder().encode(verifier))
        .pipe(Effect.orDie);
      const challenge = Buffer.from(digest).toString("base64url");
      const state = yield* randomToken;
      const startedAtMs = yield* Clock.currentTimeMillis;
      const pendingOAuth: StoredOAuth = {
        ...base,
        pendingState: state,
        pendingVerifier: verifier,
        pendingStartedAtMs: startedAtMs,
      };
      const authorizationUrl = oauth.buildAuthorizationUrl({
        discovery: {
          authorizationEndpoint: base.authorizationEndpoint,
          tokenEndpoint: base.tokenEndpoint,
        },
        clientId: base.clientId,
        redirectUri: callback.redirectUri,
        state,
        codeChallenge: challenge,
        resource: input.url,
        ...(base.scope === undefined ? {} : { scope: base.scope }),
        ...(base.accessType === undefined ? {} : { accessType: base.accessType }),
      });
      const uuid = (yield* crypto.randomUUIDv4.pipe(Effect.orDie)).replaceAll("-", "");
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      type Landed =
        | { readonly kind: "created" | "existing"; readonly connector: StoredConnector }
        | { readonly kind: "limit" };
      const landed = yield* commit<Landed>((connectors) => {
        if (input.existing !== undefined) {
          const updated = connectors.map((candidate) =>
            candidate.connectorId === input.existing?.connectorId
              ? {
                  ...candidate,
                  oauth: pendingOAuth,
                  auth: "oauth" as const,
                  status: "needs-sign-in" as McpConnectorStatus,
                  ...(input.logoUrl === undefined ? {} : { logoUrl: input.logoUrl }),
                  updatedAt,
                }
              : candidate,
          );
          const found = updated.find(
            (candidate) => candidate.connectorId === input.existing?.connectorId,
          );
          return [
            found === undefined
              ? ({ kind: "limit" } as const)
              : ({ kind: "existing", connector: found } as const),
            found === undefined ? connectors : updated,
          ] as const;
        }
        if (connectors.length >= MCP_CONNECTOR_MAX_COUNT) {
          return [{ kind: "limit" } as const, connectors] as const;
        }
        const taken = new Set(connectors.map((connector) => connector.serverName));
        const serverName =
          [
            mcpConnectorServerName(input.displayName),
            mcpConnectorServerName(input.displayName, uuid.slice(0, 4)),
            mcpConnectorServerName(input.displayName, uuid.slice(0, 6)),
          ].find((candidate) => !taken.has(candidate)) ??
          mcpConnectorServerName(input.displayName, uuid);
        const connector: StoredConnector = {
          connectorId: `${mcpConnectorSlug(input.displayName)}-${uuid.slice(0, 12)}`,
          presetId: input.presetId,
          name: input.displayName,
          serverName,
          transport: mcpConnectorLoopbackHostname(new URL(input.url).hostname)
            ? "local-http"
            : "remote-http",
          url: input.url,
          origin: new URL(input.url).origin,
          auth: "oauth",
          status: "needs-sign-in",
          oauth: pendingOAuth,
          ...(input.logoUrl === undefined ? {} : { logoUrl: input.logoUrl }),
          createdAt: updatedAt,
          updatedAt,
        };
        return [{ kind: "created", connector } as const, [...connectors, connector]] as const;
      });
      if (landed.kind === "limit") {
        return yield* Effect.fail(new McpConnectorError({ reason: "limit" }));
      }
      return { connector: toWireConnector(landed.connector), authorizationUrl };
    });

  const fetchGatewayServices = Effect.gen(function* () {
    const state = yield* SynchronizedRef.get(stateRef);
    const target = state.connectors.find(
      (connector) =>
        connector.name === "Services gateway" ||
        connector.authorizationToken !== undefined ||
        connector.oauth?.accessToken !== undefined,
    );
    if (target === undefined) return [] as ReadonlyArray<McpGatewayService>;
    const origin = yield* Effect.try({
      try: () => new URL(target.url).origin,
      catch: () => "bad-url" as const,
    }).pipe(Effect.option);
    if (Option.isNone(origin)) return [] as ReadonlyArray<McpGatewayService>;
    const token =
      Option.getOrUndefined(yield* effectiveAccessToken(target)) ?? target.authorizationToken;
    const response = yield* outboundFetch({
      url: `${origin.value}/v1/apps`,
      method: "GET",
      headers: {
        accept: "application/json",
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      timeoutMs: MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
      maxResponseBytes: 1024 * 1024,
    }).pipe(Effect.provideService(HttpClient.HttpClient, httpClient), Effect.option);
    if (Option.isNone(response) || response.value.status < 200 || response.value.status >= 300) {
      return [] as ReadonlyArray<McpGatewayService>;
    }
    const parsed = yield* decodeGatewayJson(new TextDecoder().decode(response.value.body)).pipe(
      Effect.option,
    );
    if (Option.isNone(parsed)) return [] as ReadonlyArray<McpGatewayService>;
    return parseGatewayServices(parsed.value);
  });

  let tunnelChild: NodeChildProcess.ChildProcess | null = null;
  let tunnelEndpointUrl: string | null = null;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      tunnelChild?.kill();
    }),
  );

  const runLocalCommand = (file: string, args: ReadonlyArray<string>, timeoutMs: number) =>
    Effect.promise(async (): Promise<{ ok: boolean; stdout: string; stderr: string }> => {
      try {
        const { stdout, stderr } = await execFileAsync(file, [...args], {
          timeout: timeoutMs,
          encoding: "utf8",
        });
        return { ok: true, stdout: String(stdout), stderr: String(stderr) };
      } catch (error) {
        const record = error as { stdout?: unknown; stderr?: unknown; message?: unknown };
        return {
          ok: false,
          stdout: typeof record.stdout === "string" ? record.stdout : "",
          stderr:
            typeof record.stderr === "string" && record.stderr.length > 0
              ? record.stderr
              : typeof record.message === "string"
                ? record.message
                : "command failed",
        };
      }
    });

  const getOrCreateLocalGatewaySecret = (slot: string) =>
    Effect.gen(function* () {
      const existing = yield* secrets
        .get(slot)
        .pipe(Effect.catchCause(() => Effect.succeed(Option.none<Uint8Array>())));
      if (Option.isSome(existing)) {
        const value = new TextDecoder().decode(existing.value).trim();
        if (value.length > 0) return value;
      }
      const first = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
      const second = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
      const value = `${first.replaceAll("-", "")}${second.replaceAll("-", "")}`;
      yield* secrets.set(slot, new TextEncoder().encode(value)).pipe(Effect.ignore);
      return value;
    });

  const probeLocalGatewayHealth = () =>
    outboundFetch({
      url: localGatewayHealthUrl(LOCAL_GATEWAY_ENDPOINT_URL),
      method: "GET",
      timeoutMs: 2_000,
      maxResponseBytes: 64 * 1024,
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.option,
      Effect.map(
        (response) =>
          Option.isSome(response) &&
          response.value.status >= 200 &&
          response.value.status < 300 &&
          new TextDecoder().decode(response.value.body).includes("ok"),
      ),
    );

  const pollLocalGatewayHealth = (attemptsLeft: number): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (yield* probeLocalGatewayHealth()) return true;
      if (attemptsLeft <= 0) return false;
      yield* Effect.sleep("2 seconds");
      return yield* pollLocalGatewayHealth(attemptsLeft - 1);
    });

  const ensureLocalGateway: McpConnectorsShape["ensureLocalGateway"] = (input) =>
    Effect.gen(function* () {
      let runtimeToken: string | undefined = input.runtimeToken;
      const alreadyHealthy = yield* probeLocalGatewayHealth();
      if (!alreadyHealthy) {
        const dockerCheck = yield* runLocalCommand("docker", ["--version"], 10_000);
        if (!dockerCheck.ok) {
          return {
            status: "docker-missing" as const,
            detail:
              "Docker was not found on this computer. Install Docker Desktop, then try again — or start the gateway yourself and paste its URL below.",
          };
        }
        const encryptionKey = yield* getOrCreateLocalGatewaySecret("open-connector-encryption-key");
        const storedRuntimeToken = yield* getOrCreateLocalGatewaySecret(
          "open-connector-runtime-token",
        );
        runtimeToken ??= storedRuntimeToken;
        const inspect = yield* runLocalCommand(
          "docker",
          ["inspect", "-f", "{{.State.Running}}", LOCAL_GATEWAY_CONTAINER_NAME],
          15_000,
        );
        if (inspect.ok && inspect.stdout.includes("true")) {
          // Our container is already starting; fall through to health polling.
        } else if (inspect.ok) {
          const started = yield* runLocalCommand(
            "docker",
            ["start", LOCAL_GATEWAY_CONTAINER_NAME],
            30_000,
          );
          if (!started.ok) {
            return {
              status: "failed" as const,
              detail: `Docker could not start the gateway: ${firstLine(started.stderr)}`,
            };
          }
        } else {
          const created = yield* runLocalCommand(
            "docker",
            localGatewayDockerRunArgs({ encryptionKey, runtimeToken: storedRuntimeToken }),
            180_000,
          );
          if (!created.ok) {
            return {
              status: "failed" as const,
              detail: `Docker could not start the gateway: ${firstLine(created.stderr)}`,
            };
          }
        }
        const ready = yield* pollLocalGatewayHealth(60);
        if (!ready) {
          return {
            status: "failed" as const,
            detail:
              "The gateway started but did not become healthy. Check the dak-open-connector Docker logs.",
          };
        }
      }

      if (input.mode === "local") {
        return {
          status: alreadyHealthy ? ("running" as const) : ("started" as const),
          endpointUrl: LOCAL_GATEWAY_ENDPOINT_URL,
          ...(runtimeToken === undefined ? {} : { runtimeToken }),
        };
      }

      if (runtimeToken === undefined) {
        return {
          status: "failed" as const,
          endpointUrl: LOCAL_GATEWAY_ENDPOINT_URL,
          detail:
            "A public tunnel needs a gateway token: paste your runtime token above, then start the tunnel.",
        };
      }
      if (tunnelChild !== null && tunnelEndpointUrl !== null) {
        return { status: "started" as const, endpointUrl: tunnelEndpointUrl, runtimeToken };
      }
      const cloudflaredCheck = yield* runLocalCommand("cloudflared", ["--version"], 10_000);
      if (!cloudflaredCheck.ok) {
        return {
          status: "cloudflared-missing" as const,
          endpointUrl: LOCAL_GATEWAY_ENDPOINT_URL,
          runtimeToken,
          detail:
            "cloudflared was not found. Install the Cloudflare Tunnel client, or use the local gateway URL above.",
        };
      }
      const child = NodeChildProcess.spawn(
        "cloudflared",
        ["tunnel", "--url", "http://127.0.0.1:3000"],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      tunnelChild = child;
      let output = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        output += chunk.toString();
      });
      const pollTunnel = (attemptsLeft: number): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          const found = parseCloudflareTunnelUrl(output);
          if (found !== null) {
            tunnelEndpointUrl = found;
            return true;
          }
          if (attemptsLeft <= 0) return false;
          yield* Effect.sleep("1 second");
          return yield* pollTunnel(attemptsLeft - 1);
        });
      const tunneled = yield* pollTunnel(30);
      if (!tunneled || tunnelEndpointUrl === null) {
        child.kill();
        if (tunnelChild === child) tunnelChild = null;
        return {
          status: "failed" as const,
          detail: "The tunnel did not start. Check that cloudflared can reach the local gateway.",
        };
      }
      return { status: "started" as const, endpointUrl: tunnelEndpointUrl, runtimeToken };
    });

  /**
   * One health pass over every saved connector, at most once per caller. Probe
   * results apply by id so a connect that lands mid-refresh is never lost.
   */
  const refreshIfStale = Effect.gen(function* () {
    const before = yield* SynchronizedRef.get(stateRef);
    if (before.connectors.length === 0) return;
    const nowMillis = DateTime.toEpochMillis(DateTime.toUtc(yield* DateTime.now));
    if (nowMillis - before.lastProbeAt < MCP_CONNECTOR_REFRESH_LEEWAY_MS) return;
    const claimed = yield* Ref.modify(refreshInFlight, (running): readonly [boolean, boolean] =>
      running ? [false, true] : [true, true],
    );
    if (!claimed) return;
    const applyResults = Effect.gen(function* () {
      const snapshot = (yield* SynchronizedRef.get(stateRef)).connectors;
      const snapshotUpdatedAt = new Map(
        snapshot.map((connector) => [connector.connectorId, connector.updatedAt] as const),
      );
      const results = new Map(
        yield* Effect.forEach(
          snapshot,
          (connector) =>
            Effect.gen(function* () {
              const token = Option.getOrUndefined(yield* effectiveAccessToken(connector));
              const outcome = yield* probeWithForcedRefresh(connector, token);
              return [
                connector.connectorId,
                {
                  status: statusForOutcome(connector.auth, token, outcome),
                  tools: outcome.kind === "open" ? outcome.tools : null,
                },
              ] as const;
            }),
          { concurrency: 4 },
        ),
      );
      const probed = yield* DateTime.now;
      yield* SynchronizedRef.modifyEffect(stateRef, (state) =>
        Effect.gen(function* () {
          const connectors = state.connectors.map((connector) => {
            const result = results.get(connector.connectorId);
            if (result === undefined) return connector;
            // A connect/callback/disconnect that landed mid-probe wins over
            // this stale result for the same row.
            if (connector.updatedAt !== snapshotUpdatedAt.get(connector.connectorId)) {
              return connector;
            }
            const tools = result.tools === null ? undefined : (result.tools ?? connector.tools);
            const sameTools =
              tools === connector.tools ||
              (tools !== undefined &&
                connector.tools !== undefined &&
                tools.length === connector.tools.length &&
                tools.every((tool, index) => tool === connector.tools?.[index]));
            if (result.status === connector.status && sameTools) return connector;
            const { tools: _staleTools, ...rest } = connector;
            return {
              ...rest,
              status: result.status,
              ...(tools === undefined ? {} : { tools }),
              updatedAt: DateTime.formatIso(probed),
            };
          });
          const changed = connectors.some(
            (connector, index) => connector !== state.connectors[index],
          );
          if (changed) {
            yield* persist(connectors);
            injection.setConnectedConnectors(injectionEntries(connectors));
          }
          return [undefined, { connectors, lastProbeAt: DateTime.toEpochMillis(probed) }] as const;
        }),
      );
    });
    yield* applyResults.pipe(
      Effect.catchCause((cause) => Effect.logWarning("MCP connector refresh failed", { cause })),
      Effect.ensuring(Ref.set(refreshInFlight, false)),
    );
  });

  const googleSetupStatus: Effect.Effect<McpConnectorGoogleSetupStatus> = Effect.gen(function* () {
    const stored = yield* readGoogleOAuthClient();
    const callback = yield* ensureCallbackServer.pipe(Effect.option);
    const callbackUri =
      callback._tag === "Some"
        ? callback.value.redirectUri
        : `http://127.0.0.1:${configuredCallbackPort()}/mcp-connectors/oauth/callback`;
    return { configured: stored !== undefined, callbackUri };
  });

  const googleSetupSave: McpConnectorsShape["googleSetupSave"] = (input) =>
    Effect.gen(function* () {
      const clientId = input.clientId.trim();
      const clientSecret = input.clientSecret.trim();
      if (clientId.length === 0 || clientSecret.length === 0) {
        return yield* Effect.fail(new McpConnectorError({ reason: "invalid-input" }));
      }
      yield* secrets
        .set(
          GOOGLE_OAUTH_CLIENT_SLOT,
          new TextEncoder().encode(encodeGoogleOAuthClientJson({ clientId, clientSecret })),
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Failed to save Google OAuth client", { cause }).pipe(
              Effect.as(undefined),
              Effect.andThen(
                Effect.fail(
                  new McpConnectorError({
                    reason: "invalid-input",
                    detail: "The Google OAuth client could not be saved.",
                  }),
                ),
              ),
            ),
          ),
        );
      return yield* googleSetupStatus;
    });

  const googleSetupClear: McpConnectorsShape["googleSetupClear"] = () =>
    Effect.gen(function* () {
      yield* secrets.remove(GOOGLE_OAUTH_CLIENT_SLOT).pipe(Effect.ignore);
      return yield* googleSetupStatus;
    });

  const presetOauthClientStatus = (
    presetId: string,
    clients: StoredPresetOAuthClients,
    googleConfigured: boolean,
  ): McpConnectorOauthClientStatus => ({
    presetId,
    configured:
      clients[presetId] !== undefined ||
      staticOAuthClientFor(presetId) !== undefined ||
      (presetId.startsWith("google-") && googleConfigured),
  });

  const oauthClientSave: McpConnectorsShape["oauthClientSave"] = (input) =>
    Effect.gen(function* () {
      const preset = MCP_CONNECTOR_PRESETS.find((entry) => entry.presetId === input.presetId);
      const clientId = input.clientId.trim();
      if (preset === undefined || clientId.length === 0) {
        return yield* Effect.fail(new McpConnectorError({ reason: "invalid-input" }));
      }
      const clientSecret = input.clientSecret?.trim();
      const clients = yield* readOauthClients();
      yield* persistOauthClients({
        ...clients,
        [preset.presetId]: {
          clientId,
          ...(clientSecret === undefined || clientSecret.length === 0 ? {} : { clientSecret }),
        },
      });
      return { presetId: preset.presetId, configured: true } as const;
    });

  const oauthClientClear: McpConnectorsShape["oauthClientClear"] = (input) =>
    Effect.gen(function* () {
      const preset = MCP_CONNECTOR_PRESETS.find((entry) => entry.presetId === input.presetId);
      if (preset === undefined) {
        return yield* Effect.fail(new McpConnectorError({ reason: "invalid-input" }));
      }
      const clients = yield* readOauthClients();
      const { [preset.presetId]: _removed, ...rest } = clients;
      yield* persistOauthClients(rest);
      const googleConfigured = (yield* readGoogleOAuthClient()) !== undefined;
      return presetOauthClientStatus(preset.presetId, rest, googleConfigured);
    });

  const list: McpConnectorsShape["list"] = Effect.gen(function* () {
    const pass = yield* Effect.forkIn(refreshIfStale, scope);
    yield* Fiber.join(pass).pipe(Effect.timeoutOption(LIST_REFRESH_WAIT));
    const state = yield* SynchronizedRef.get(stateRef);
    const gatewayServices = yield* fetchGatewayServices;
    return {
      connectors: state.connectors.map(toWireConnector),
      ...(gatewayServices.length > 0 ? { gatewayServices } : {}),
      presets: [...MCP_CONNECTOR_PRESETS],
      remaining: Math.max(0, MCP_CONNECTOR_MAX_COUNT - state.connectors.length),
      checking: yield* Ref.get(refreshInFlight),
      googleSetup: yield* googleSetupStatus,
      oauthClients: yield* Effect.gen(function* () {
        const clients = yield* readOauthClients();
        const googleConfigured = (yield* readGoogleOAuthClient()) !== undefined;
        return MCP_CONNECTOR_PRESETS.filter((preset) => preset.auth === "oauth").map((preset) =>
          presetOauthClientStatus(preset.presetId, clients, googleConfigured),
        );
      }),
    };
  });

  const connect: McpConnectorsShape["connect"] = (input) =>
    Effect.gen(function* () {
      const preset =
        input.presetId === undefined
          ? undefined
          : MCP_CONNECTOR_PRESETS.find((entry) => entry.presetId === input.presetId);
      if (input.presetId !== undefined && preset === undefined) {
        return yield* Effect.fail(
          new McpConnectorError({
            reason: "invalid-input",
            detail: `Unknown preset "${input.presetId}".`,
          }),
        );
      }
      const rawUrl = input.url ?? preset?.url;
      if (rawUrl === undefined || rawUrl.trim().length === 0) {
        return yield* Effect.fail(new McpConnectorError({ reason: "invalid-input" }));
      }
      const normalized = normalizeMcpConnectorUrl(rawUrl);
      if (!normalized.ok) {
        return yield* Effect.fail(
          new McpConnectorError({ reason: "invalid-url", detail: normalized.error }),
        );
      }
      const displayName = displayNameFor(input, preset?.name, normalized.url);
      const trimmedToken = input.authorizationToken?.trim();
      const authorizationToken =
        trimmedToken !== undefined && trimmedToken.length > 0 ? trimmedToken : undefined;
      if (
        authorizationToken !== undefined &&
        authorizationToken.length > MAX_AUTHORIZATION_TOKEN_LENGTH
      ) {
        return yield* Effect.fail(
          new McpConnectorError({ reason: "invalid-input", detail: "Access token is too long." }),
        );
      }
      const oauthClientId = input.oauthClientId?.trim();
      const oauthClientSecret = input.oauthClientSecret?.trim();
      if (
        (oauthClientId === undefined || oauthClientId.length === 0) &&
        oauthClientSecret !== undefined &&
        oauthClientSecret.length > 0
      ) {
        return yield* Effect.fail(
          new McpConnectorError({
            reason: "invalid-input",
            detail: "An OAuth client ID is required when a client secret is provided.",
          }),
        );
      }
      const customOAuthClient =
        oauthClientId !== undefined && oauthClientId.length > 0
          ? {
              clientId: oauthClientId,
              ...(oauthClientSecret !== undefined && oauthClientSecret.length > 0
                ? { clientSecret: oauthClientSecret }
                : {}),
            }
          : undefined;

      // Reconnecting an existing row retries its probe rather than duplicating it.
      const existing = (yield* SynchronizedRef.get(stateRef)).connectors.find(
        (connector) => connector.url === normalized.url,
      );
      if (existing !== undefined) {
        if (authorizationToken !== undefined) {
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          yield* commit(
            (connectors) =>
              [
                undefined,
                connectors.map((connector) =>
                  connector.connectorId === existing.connectorId
                    ? { ...connector, authorizationToken, updatedAt }
                    : connector,
                ),
              ] as const,
          );
        }
        const currentStored =
          (yield* SynchronizedRef.get(stateRef)).connectors.find(
            (connector) => connector.connectorId === existing.connectorId,
          ) ?? existing;
        const effectiveToken =
          authorizationToken ?? Option.getOrUndefined(yield* effectiveAccessToken(currentStored));
        const outcome = yield* probeWithForcedRefresh(currentStored, effectiveToken);
        const needsOAuth =
          (currentStored.auth === "oauth" || preset?.auth === "oauth") &&
          effectiveToken === undefined;
        if (outcome.kind === "needs-sign-in" || needsOAuth) {
          const started = yield* startOAuthFlow({
            url: existing.url,
            displayName: existing.name,
            presetId: existing.presetId,
            existing: currentStored,
          }).pipe(
            Effect.catchTags({
              McpConnectorOAuthError: (error) =>
                Effect.fail(
                  new McpConnectorError({
                    reason: "sign-in-required",
                    detail: `${existing.name} requires a sign-in that could not be started yet: ${error.detail}`,
                  }),
                ),
            }),
          );
          return { connector: started.connector, authorizationUrl: started.authorizationUrl };
        }
        const status = statusForOutcome(currentStored.auth, effectiveToken, outcome);
        const probedAt = DateTime.formatIso(yield* DateTime.now);
        yield* commit(
          (connectors) =>
            [
              undefined,
              connectors.map((connector) => {
                if (connector.connectorId !== existing.connectorId) return connector;
                const { tools: _staleTools, ...rest } = connector;
                const tools =
                  outcome.kind === "open" ? (outcome.tools ?? connector.tools) : undefined;
                return {
                  ...rest,
                  status,
                  ...(tools === undefined ? {} : { tools }),
                  updatedAt: probedAt,
                };
              }),
            ] as const,
        );
        const current = (yield* SynchronizedRef.get(stateRef)).connectors.find(
          (connector) => connector.connectorId === existing.connectorId,
        );
        return {
          connector: toWireConnector(
            current ?? {
              ...existing,
              status,
              ...(authorizationToken === undefined ? {} : { authorizationToken }),
            },
          ),
        };
      }

      const outcome = yield* probe(normalized.url, authorizationToken);
      if (outcome.kind === "unreachable") {
        return yield* Effect.fail(
          new McpConnectorError({ reason: "unreachable", detail: outcome.detail }),
        );
      }
      if (outcome.kind === "invalid") {
        return yield* Effect.fail(new McpConnectorError({ reason: "probe-failed" }));
      }
      // Prefer the name the server reports over the hostname when the user did
      // not type one and no preset names it.
      const resolvedDisplayName =
        input.name?.trim() !== undefined && input.name.trim().length > 0
          ? displayName
          : preset?.name !== undefined
            ? displayName
            : outcome.kind === "open" && outcome.serverName !== undefined
              ? outcome.serverName
              : displayName;
      const detectedLogoUrl = outcome.kind === "open" ? outcome.logoUrl : undefined;
      if (
        outcome.kind === "needs-sign-in" ||
        (preset?.auth === "oauth" && authorizationToken === undefined)
      ) {
        const started = yield* startOAuthFlow({
          url: normalized.url,
          displayName: resolvedDisplayName,
          presetId: preset?.presetId ?? null,
          ...(preset === undefined && customOAuthClient !== undefined
            ? { client: customOAuthClient }
            : {}),
          ...(detectedLogoUrl === undefined ? {} : { logoUrl: detectedLogoUrl }),
        }).pipe(
          Effect.catchTags({
            McpConnectorOAuthError: (error) =>
              Effect.fail(
                new McpConnectorError({
                  reason: "sign-in-required",
                  detail: `${resolvedDisplayName} requires a sign-in that could not be started yet: ${error.detail}`,
                }),
              ),
          }),
        );
        return { connector: started.connector, authorizationUrl: started.authorizationUrl };
      }

      // A custom server may answer initialize anonymously (Google-style) while
      // its tools still require OAuth. When it publishes OAuth metadata, save it
      // as a sign-in connector instead of a false "connected" row.
      if (
        preset === undefined &&
        authorizationToken === undefined &&
        outcome.kind === "open" &&
        (yield* customServerAdvertisesOAuth(normalized.url))
      ) {
        const started = yield* startOAuthFlow({
          url: normalized.url,
          displayName: resolvedDisplayName,
          presetId: null,
          ...(customOAuthClient === undefined ? {} : { client: customOAuthClient }),
          ...(detectedLogoUrl === undefined ? {} : { logoUrl: detectedLogoUrl }),
        }).pipe(
          Effect.catchTags({
            McpConnectorOAuthError: (error) =>
              Effect.fail(
                new McpConnectorError({
                  reason: "sign-in-required",
                  detail: `${resolvedDisplayName} requires a sign-in that could not be started yet: ${error.detail}`,
                }),
              ),
          }),
        );
        return { connector: started.connector, authorizationUrl: started.authorizationUrl };
      }

      const uuid = (yield* crypto.randomUUIDv4.pipe(Effect.orDie)).replaceAll("-", "");
      const now = yield* DateTime.now;
      type Landed =
        | { readonly kind: "created" | "existing"; readonly connector: StoredConnector }
        | { readonly kind: "limit" };
      // The duplicate and limit checks run here, under the ref's semaphore: two
      // connects of one URL can both pass the pre-check above while probing.
      const landed = yield* commit<Landed>((connectors) => {
        const duplicate = connectors.find((connector) => connector.url === normalized.url);
        if (duplicate !== undefined) {
          return [{ kind: "existing", connector: duplicate }, connectors] as const;
        }
        if (connectors.length >= MCP_CONNECTOR_MAX_COUNT) {
          return [{ kind: "limit" }, connectors] as const;
        }
        const taken = new Set(connectors.map((connector) => connector.serverName));
        const serverName =
          [
            mcpConnectorServerName(resolvedDisplayName),
            mcpConnectorServerName(resolvedDisplayName, uuid.slice(0, 4)),
            mcpConnectorServerName(resolvedDisplayName, uuid.slice(0, 6)),
          ].find((candidate) => !taken.has(candidate)) ??
          mcpConnectorServerName(resolvedDisplayName, uuid);
        const connector: StoredConnector = {
          connectorId: `${mcpConnectorSlug(resolvedDisplayName)}-${uuid.slice(0, 12)}`,
          presetId: preset?.presetId ?? null,
          ...(authorizationToken === undefined ? {} : { authorizationToken }),
          name: resolvedDisplayName,
          serverName,
          transport: mcpConnectorLoopbackHostname(new URL(normalized.url).hostname)
            ? "local-http"
            : "remote-http",
          url: normalized.url,
          origin: normalized.origin,
          auth: preset?.auth ?? "none",
          status: "connected",
          ...(outcome.tools === undefined ? {} : { tools: outcome.tools }),
          ...(detectedLogoUrl === undefined ? {} : { logoUrl: detectedLogoUrl }),
          createdAt: DateTime.formatIso(now),
          updatedAt: DateTime.formatIso(now),
        };
        return [
          { kind: "created", connector } satisfies Landed,
          [...connectors, connector] as const,
        ] as const;
      });
      if (landed.kind === "limit") {
        return yield* Effect.fail(new McpConnectorError({ reason: "limit" }));
      }
      return { connector: toWireConnector(landed.connector) };
    });

  const disconnect: McpConnectorsShape["disconnect"] = (input) =>
    commit((connectors) => {
      const next = connectors.filter((connector) => connector.connectorId !== input.connectorId);
      return [{ removed: next.length !== connectors.length }, next] as const;
    }).pipe(Effect.map((result) => ({ removed: result.removed })));

  const forward: McpConnectorsShape["forward"] = (input) =>
    Effect.gen(function* () {
      const connector = (yield* SynchronizedRef.get(stateRef)).connectors.find(
        (entry) => entry.connectorId === input.connectorId,
      );
      if (connector === undefined) {
        return yield* Effect.fail(new McpConnectorError({ reason: "not-found" }));
      }
      const attemptForward = (token: string | undefined) =>
        forwardViaClient({
          url: connector.url,
          method: input.method,
          headers: input.headers,
          ...(token === undefined ? {} : { authorizationToken: token }),
          ...(input.body === undefined ? {} : { body: input.body }),
        });
      let outcome = yield* attemptForward(
        Option.getOrUndefined(yield* effectiveAccessToken(connector)),
      );
      if (outcome.kind === "auth-required" && connector.oauth?.refreshToken !== undefined) {
        const refreshed = yield* refreshStoredOAuth(connector, true);
        if (Option.isSome(refreshed)) {
          outcome = yield* attemptForward(Option.getOrUndefined(refreshed));
        }
      }
      switch (outcome.kind) {
        case "pass": {
          // A pass proves the server is alive again after a failed attempt.
          if (connector.status !== "connected")
            yield* updateStatus(connector.connectorId, "connected");
          return outcome;
        }
        case "auth-required": {
          yield* updateStatus(connector.connectorId, "needs-sign-in");
          return {
            kind: "json-error",
            id: proxy.jsonRpcRequestId(input.body),
            code: proxy.connectorProxyErrorCode("sign-in"),
            message: `${connector.name} requires a sign-in that has not been set up yet.`,
          };
        }
        case "blocked": {
          const reason = outcome.error.reason;
          // Connection-level refusals downgrade the row; a stalled or oversized
          // answer may be the tool, not the server, so the status stands.
          if (
            reason === "network" ||
            reason === "local-address" ||
            reason === "redirect" ||
            reason === "invalid-url"
          ) {
            yield* updateStatus(connector.connectorId, "unreachable");
          }
          return {
            kind: "json-error",
            id: proxy.jsonRpcRequestId(input.body),
            code: proxy.connectorProxyErrorCode(reason),
            message: blockedMessage(connector.name, reason, outcome.error.detail),
          };
        }
      }
    });

  return {
    list,
    connect,
    disconnect,
    googleSetupSave,
    googleSetupClear,
    oauthClientSave,
    oauthClientClear,
    forward,
    ensureLocalGateway,
  } satisfies McpConnectorsShape;
});

/**
 * The service itself is pure bookkeeping; probes run on the shared fetch
 * client, so it is provided inside the layer.
 */
export const layer: Layer.Layer<
  McpConnectors,
  never,
  ServerSecretStore.ServerSecretStore | Crypto.Crypto
> = Layer.effect(McpConnectors, make).pipe(Layer.provide(FetchHttpClient.layer));
