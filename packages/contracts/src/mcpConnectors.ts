import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** How a connector authenticates to its server. `oauth` sign-in arrives with the OAuth phase. */
export const McpConnectorAuthKind = Schema.Literals(["none", "oauth"]);
export type McpConnectorAuthKind = typeof McpConnectorAuthKind.Type;

/** A curated catalog entry the settings UI offers alongside a custom URL. */
export const McpConnectorPreset = Schema.Struct({
  presetId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  /** Default endpoint URL; still probed before anything is saved. */
  url: TrimmedNonEmptyString,
  auth: McpConnectorAuthKind,
});
export type McpConnectorPreset = typeof McpConnectorPreset.Type;

/**
 * Outbound connectors always speak streamable HTTP through the environment's
 * own proxy route; `local-http` is reserved for loopback servers.
 */
export const McpConnectorTransport = Schema.Literals(["remote-http", "local-http"]);
export type McpConnectorTransport = typeof McpConnectorTransport.Type;

export const McpConnectorStatus = Schema.Literals(["connected", "unreachable", "needs-sign-in"]);
export type McpConnectorStatus = typeof McpConnectorStatus.Type;

/** A saved connector as clients see it. Credentials never cross this boundary. */
export const McpConnector = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
  presetId: Schema.NullOr(TrimmedNonEmptyString),
  /** Display name; may differ from the preset it was created from. */
  name: TrimmedNonEmptyString,
  /**
   * The server name providers register it under, suffixed with `_connector`
   * so a config deep-merge cannot collide it with a provider's own server.
   */
  serverName: TrimmedNonEmptyString,
  transport: McpConnectorTransport,
  /** Full stored URL. Credentials are rejected at save time, so this is safe to show. */
  url: TrimmedNonEmptyString,
  /** URL origin only, for logs and UI grouping. */
  origin: TrimmedNonEmptyString,
  auth: McpConnectorAuthKind,
  status: McpConnectorStatus,
  /** Tool names last seen during a successful health probe; absent until probed. */
  tools: Schema.optional(Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(200))),
  /** Absolute URL of the server's own logo, detected from its MCP initialize result. */
  logoUrl: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type McpConnector = typeof McpConnector.Type;

/** One service a gateway connector can serve, with its connection state there. */
export const McpGatewayService = Schema.Struct({
  serviceId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  connected: Schema.Boolean,
});
export type McpGatewayService = typeof McpGatewayService.Type;

export const McpConnectorGoogleSetupStatus = Schema.Struct({
  configured: Schema.Boolean,
  /** Exact loopback redirect URI to register in Google Cloud Console. */
  callbackUri: TrimmedNonEmptyString,
});
export type McpConnectorGoogleSetupStatus = typeof McpConnectorGoogleSetupStatus.Type;

export const McpConnectorGoogleSetupSaveInput = Schema.Struct({
  clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  clientSecret: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
});
export type McpConnectorGoogleSetupSaveInput = typeof McpConnectorGoogleSetupSaveInput.Type;

export const McpConnectorGoogleSetupClearInput = Schema.Struct({});
export type McpConnectorGoogleSetupClearInput = typeof McpConnectorGoogleSetupClearInput.Type;

/** A user-registered OAuth client for one preset whose server has no dynamic registration. */
export const McpConnectorOauthClientStatus = Schema.Struct({
  presetId: TrimmedNonEmptyString,
  configured: Schema.Boolean,
});
export type McpConnectorOauthClientStatus = typeof McpConnectorOauthClientStatus.Type;

export const McpConnectorOauthClientSaveInput = Schema.Struct({
  presetId: TrimmedNonEmptyString,
  clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  /** Omit for public clients (PKCE with no secret). */
  clientSecret: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))),
});
export type McpConnectorOauthClientSaveInput = typeof McpConnectorOauthClientSaveInput.Type;

export const McpConnectorOauthClientClearInput = Schema.Struct({
  presetId: TrimmedNonEmptyString,
});
export type McpConnectorOauthClientClearInput = typeof McpConnectorOauthClientClearInput.Type;

export const McpConnectorsListInput = Schema.Struct({});

export const McpConnectorsListResult = Schema.Struct({
  connectors: Schema.Array(McpConnector),
  /** Services the connected gateway reports, when it could be asked. */
  gatewayServices: Schema.optional(Schema.Array(McpGatewayService)),
  presets: Schema.Array(McpConnectorPreset),
  /** How many more connectors may be added before the limit. */
  remaining: Schema.Number,
  /**
   * A health pass is still running, so some statuses may be about to change.
   * Clients re-read until it clears rather than showing a stale label as fact.
   */
  checking: Schema.Boolean,
  /** User-supplied Google Workspace OAuth client shared by all Google presets. */
  googleSetup: Schema.optional(McpConnectorGoogleSetupStatus),
  /** User-registered OAuth clients for presets without dynamic registration. */
  oauthClients: Schema.optional(Schema.Array(McpConnectorOauthClientStatus)),
});
export type McpConnectorsListResult = typeof McpConnectorsListResult.Type;

/**
 * Connect by catalog preset, by explicit URL, or both (preset id for
 * provenance). `authorizationToken` is a bearer token for runtimes that
 * require one (for example OpenConnector); it is stored only in the
 * environment's connector vault and never returned by list/connect results.
 */
export const McpConnectorConnectInput = Schema.Struct({
  presetId: Schema.optional(TrimmedNonEmptyString),
  url: Schema.optional(TrimmedNonEmptyString),
  name: Schema.optional(TrimmedNonEmptyString),
  authorizationToken: Schema.optionalKey(TrimmedNonEmptyString),
  /** Pre-registered OAuth client for custom servers without dynamic registration. */
  oauthClientId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))),
  oauthClientSecret: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4096))),
});
export type McpConnectorConnectInput = typeof McpConnectorConnectInput.Type;

export const McpConnectorConnectResult = Schema.Struct({
  connector: McpConnector,
  /** Set once sign-in exists: the browser URL the user must visit before the connector can save. */
  authorizationUrl: Schema.optional(TrimmedNonEmptyString),
});
export type McpConnectorConnectResult = typeof McpConnectorConnectResult.Type;

/** How to make a local gateway reachable: loopback only, or via a public tunnel. */
export const McpLocalGatewayMode = Schema.Literals(["local", "tunnel"]);
export type McpLocalGatewayMode = typeof McpLocalGatewayMode.Type;

export const McpLocalGatewayEnsureInput = Schema.Struct({
  mode: McpLocalGatewayMode,
  /** Runtime token typed by the user; required before exposing a public tunnel. */
  runtimeToken: Schema.optionalKey(TrimmedNonEmptyString),
});
export type McpLocalGatewayEnsureInput = typeof McpLocalGatewayEnsureInput.Type;

/**
 * Outcome of ensuring a local gateway. `runtimeToken` is present only when
 * DAK spawned the gateway with its own generated token; it is meant to be
 * passed straight into a connect call and never displayed.
 */
export const McpLocalGatewayEnsureResult = Schema.Struct({
  status: Schema.Literals([
    "running",
    "started",
    "docker-missing",
    "cloudflared-missing",
    "failed",
  ]),
  endpointUrl: Schema.optionalKey(TrimmedNonEmptyString),
  runtimeToken: Schema.optionalKey(TrimmedNonEmptyString),
  detail: Schema.optionalKey(Schema.String),
});
export type McpLocalGatewayEnsureResult = typeof McpLocalGatewayEnsureResult.Type;

export const McpConnectorDisconnectInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
});
export type McpConnectorDisconnectInput = typeof McpConnectorDisconnectInput.Type;

export const McpConnectorDisconnectResult = Schema.Struct({
  removed: Schema.Boolean,
});
export type McpConnectorDisconnectResult = typeof McpConnectorDisconnectResult.Type;

export const McpConnectorErrorReason = Schema.Literals([
  "invalid-input",
  "invalid-url",
  "duplicate",
  "limit",
  "unreachable",
  "sign-in-required",
  "not-found",
  "probe-failed",
]);
export type McpConnectorErrorReason = typeof McpConnectorErrorReason.Type;

export class McpConnectorError extends Schema.TaggedError<McpConnectorError>()(
  "McpConnectorError",
  {
    reason: McpConnectorErrorReason,
    /** Extra detail beyond the reason's default sentence, e.g. a URL error code. */
    detail: Schema.optional(Schema.String),
    connectorId: Schema.optional(TrimmedNonEmptyString),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-input":
        return "A preset id or URL is required.";
      case "invalid-url":
        return this.detail === undefined
          ? "That URL cannot be used as an MCP server."
          : `That URL cannot be used as an MCP server: ${this.detail}.`;
      case "duplicate":
        return "That server is already connected.";
      case "limit":
        return "This environment already has the maximum number of connectors.";
      case "unreachable":
        return this.detail === undefined
          ? "The MCP server could not be reached."
          : `The MCP server could not be reached: ${this.detail}.`;
      case "sign-in-required":
        return this.detail === undefined
          ? "This MCP server requires a sign-in that is not available yet."
          : `${this.detail}`;
      case "not-found":
        return "That connector no longer exists.";
      case "probe-failed":
        return "The MCP server answered in a way this environment could not understand.";
    }
  }
}
