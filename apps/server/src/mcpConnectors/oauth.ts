import { MCP_CONNECTOR_CONNECT_TIMEOUT_MS } from "@dak/shared/mcpConnectors";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { outboundFetch } from "./outbound.ts";

/**
 * MCP OAuth client: authorization-server discovery (RFC 9728 protected
 * resource metadata + OIDC discovery), dynamic client registration
 * (RFC 7591), and PKCE (RFC 7636) authorization-code exchange/refresh.
 * All fetches go through the outbound guardrail client, and failures are
 * safe, generic messages: no endpoint response bodies leak into errors.
 */
export class McpConnectorOAuthError extends Data.TaggedError("McpConnectorOAuthError")<{
  readonly detail: string;
}> {}

const fail = (detail: string) => new McpConnectorOAuthError({ detail });

export interface OAuthDiscovery {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint?: string;
  readonly scopesSupported?: ReadonlyArray<string>;
  readonly tokenEndpointAuthMethods?: ReadonlyArray<string>;
  readonly clientIdMetadataDocumentSupported?: boolean;
  /** Scope to request: the server's own hint, never invented by DAK. */
  readonly scope?: string;
}

export interface OAuthClientRegistration {
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly authMethod: string;
}

export interface OAuthTokenSet {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresAtMs?: number;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringField = (record: Record<string, unknown>, field: string): string | undefined => {
  const value = record[field];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

const fetchJson = (
  url: string,
  init?: { readonly headers?: Record<string, string>; readonly body?: string },
) =>
  Effect.gen(function* () {
    const response = yield* outboundFetch({
      url,
      method: init?.body === undefined ? "GET" : "POST",
      headers: { accept: "application/json", ...(init?.headers ?? {}) },
      ...(init?.body === undefined ? {} : { body: new TextEncoder().encode(init.body) }),
      timeoutMs: MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
      maxResponseBytes: MAX_RESPONSE_BYTES,
    }).pipe(Effect.catch(() => Effect.fail(fail("discovery request failed"))));
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(fail(`discovery request failed with HTTP ${response.status}`));
    }
    const json = yield* Effect.try({
      try: () => decodeJson(new TextDecoder().decode(response.body)),
      catch: () => fail("discovery response was not JSON"),
    });
    return { headers: response.headers, json };
  });

const initializeBody = encodeJson({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "dak", version: "1.0.0" },
  },
});

/** Parses `resource_metadata="..."` out of a WWW-Authenticate challenge. */
function resourceMetadataUrl(wwwAuthenticate: string | undefined): string | null {
  if (wwwAuthenticate === undefined) return null;
  const match = /resource_metadata="([^"]+)"/u.exec(wwwAuthenticate);
  return match?.[1] ?? null;
}

/** Parses `scope="..."` out of a WWW-Authenticate challenge. */
function challengeScope(wwwAuthenticate: string | undefined): string | undefined {
  if (wwwAuthenticate === undefined) return undefined;
  const match = /(?:^|[\s,])scope="([^"]+)"/u.exec(wwwAuthenticate);
  const value = match?.[1]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/**
 * Where an authorization server may publish its metadata, in the order the MCP
 * authorization spec tells clients to try: RFC 8414 first (the form MCP servers,
 * including DAK's own, publish), then the two OIDC discovery spellings. For an
 * issuer with a path, RFC 8414 inserts the well-known segment between host and
 * path, while OIDC discovery appends it.
 */
export const authorizationServerMetadataUrls = (issuer: string): string[] => {
  const parsed = new URL(issuer);
  const path = parsed.pathname.replace(/\/+$/u, "");
  return [
    ...new Set([
      `${parsed.origin}/.well-known/oauth-authorization-server${path}`,
      `${parsed.origin}/.well-known/openid-configuration${path}`,
      `${parsed.origin}${path}/.well-known/openid-configuration`,
    ]),
  ];
};

const protectedResourceMetadataUrls = (mcpUrl: string, challenge?: string): string[] => {
  const parsed = new URL(mcpUrl);
  const wellKnown = `${parsed.origin}/.well-known/oauth-protected-resource`;
  const pathSuffix = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const candidates = [
    challenge === undefined ? null : resourceMetadataUrl(challenge),
    `${wellKnown}${pathSuffix}`,
    wellKnown,
  ];
  return [...new Set(candidates.filter((url): url is string => url !== null))];
};

const stringArrayField = (record: Record<string, unknown>, field: string) => {
  const value = record[field];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : undefined;
};

const discoveryFromConfiguration = (
  configuration: Record<string, unknown>,
  resourceScope: string | undefined,
): Effect.Effect<OAuthDiscovery, McpConnectorOAuthError> =>
  Effect.gen(function* () {
    const authorizationEndpoint = stringField(configuration, "authorization_endpoint");
    const tokenEndpoint = stringField(configuration, "token_endpoint");
    if (authorizationEndpoint === undefined || tokenEndpoint === undefined) {
      return yield* Effect.fail(fail("authorization server metadata is incomplete"));
    }
    const registrationEndpoint = stringField(configuration, "registration_endpoint");
    const scopesSupported = stringArrayField(configuration, "scopes_supported");
    const tokenEndpointAuthMethods = stringArrayField(
      configuration,
      "token_endpoint_auth_methods_supported",
    );
    const scope = resourceScope ?? scopesSupported?.join(" ");
    return {
      authorizationEndpoint,
      tokenEndpoint,
      ...(registrationEndpoint === undefined ? {} : { registrationEndpoint }),
      ...(scope === undefined || scope.length === 0 ? {} : { scope }),
      ...(scopesSupported === undefined ? {} : { scopesSupported }),
      ...(tokenEndpointAuthMethods === undefined ? {} : { tokenEndpointAuthMethods }),
      ...(configuration.client_id_metadata_document_supported === true
        ? { clientIdMetadataDocumentSupported: true }
        : {}),
    } satisfies OAuthDiscovery;
  });

/**
 * Finds the authorization server for an MCP endpoint: an unauthenticated
 * initialize tells us where its protected-resource metadata lives, then OIDC
 * discovery on that authorization server gives the endpoints. Some servers
 * (Atlassian) publish no protected-resource metadata and no challenge hint;
 * `issuerHint` is the last-resort issuer for those known presets.
 */
export const discoverAuthorizationServer = (
  mcpUrl: string,
  issuerHint?: string,
  metadataUrlOverride?: string,
) =>
  Effect.gen(function* () {
    if (metadataUrlOverride !== undefined) {
      const { json } = yield* fetchJson(metadataUrlOverride);
      if (!isRecord(json))
        return yield* Effect.fail(fail("authorization server metadata is incomplete"));
      return yield* discoveryFromConfiguration(json, undefined);
    }
    const challengeResponse = yield* outboundFetch({
      url: mcpUrl,
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: new TextEncoder().encode(initializeBody),
      timeoutMs: MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
      maxResponseBytes: MAX_RESPONSE_BYTES,
    }).pipe(Effect.option);
    const challenge =
      challengeResponse._tag === "Some"
        ? challengeResponse.value.headers["www-authenticate"]
        : undefined;

    let authorizationServer: string | undefined;
    let resourceScope: string | undefined = challengeScope(challenge);
    for (const metadataUrl of protectedResourceMetadataUrls(mcpUrl, challenge)) {
      const fetched = yield* fetchJson(metadataUrl).pipe(Effect.option);
      if (fetched._tag !== "Some") continue;
      const servers = isRecord(fetched.value.json)
        ? fetched.value.json.authorization_servers
        : undefined;
      if (Array.isArray(servers)) {
        const first = servers.find((value): value is string => typeof value === "string");
        if (first !== undefined) {
          authorizationServer = first;
          // Without a scope in the challenge, the resource's own list is the next hint.
          const supported = isRecord(fetched.value.json)
            ? fetched.value.json.scopes_supported
            : undefined;
          if (resourceScope === undefined && Array.isArray(supported)) {
            const names = supported.filter(
              (value): value is string => typeof value === "string" && value.length > 0,
            );
            if (names.length > 0) resourceScope = names.join(" ");
          }
          break;
        }
      }
    }
    if (authorizationServer === undefined) authorizationServer = issuerHint;
    if (authorizationServer === undefined) {
      return yield* Effect.fail(fail("no authorization server metadata found"));
    }

    let configuration: Record<string, unknown> | undefined;
    const issuerUrl = yield* Effect.try({
      try: () => new URL(authorizationServer),
      catch: () => fail("authorization server address was not a URL"),
    });
    for (const metadataUrl of authorizationServerMetadataUrls(issuerUrl.href)) {
      const fetched = yield* fetchJson(metadataUrl).pipe(Effect.option);
      if (fetched._tag === "Some" && isRecord(fetched.value.json)) {
        configuration = fetched.value.json;
        break;
      }
    }
    if (configuration === undefined) {
      return yield* Effect.fail(fail("authorization server metadata could not be found"));
    }
    return yield* discoveryFromConfiguration(configuration, resourceScope);
  });

const IMPLEMENTABLE_TOKEN_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"];

/**
 * Picks the token-endpoint auth method to register with. Prefer a public
 * PKCE client (`none`); some authorization servers (Supabase) reject that
 * and only issue confidential clients, in which case we register for a
 * secret and authenticate with it at the token endpoint. Order matches
 * mcp-remote: `none`, then `client_secret_post`, then `client_secret_basic`.
 */
export const pickTokenEndpointAuthMethod = (methods: ReadonlyArray<string> | undefined): string => {
  if (methods === undefined) return "none";
  for (const preferred of IMPLEMENTABLE_TOKEN_AUTH_METHODS) {
    if (methods.includes(preferred)) return preferred;
  }
  return methods[0] ?? "none";
};

/** Registers DAK as an OAuth client, public (PKCE) where the server allows it. */
export const registerOAuthClient = (discovery: OAuthDiscovery, redirectUri: string) => {
  const authMethod = pickTokenEndpointAuthMethod(discovery.tokenEndpointAuthMethods);
  const body = encodeJson({
    client_name: "DAK",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
  });
  return Effect.gen(function* () {
    if (discovery.registrationEndpoint === undefined) {
      return yield* Effect.fail(fail("server does not accept dynamic client registration"));
    }
    const { json } = yield* fetchJson(discovery.registrationEndpoint, {
      headers: { "content-type": "application/json" },
      body,
    });
    if (!isRecord(json)) return yield* Effect.fail(fail("registration response was not an object"));
    const clientId = stringField(json, "client_id");
    if (clientId === undefined)
      return yield* Effect.fail(fail("registration returned no client id"));
    const clientSecret = stringField(json, "client_secret");
    const grantedMethod = stringField(json, "token_endpoint_auth_method");
    return {
      clientId,
      ...(clientSecret === undefined ? {} : { clientSecret }),
      authMethod:
        grantedMethod !== undefined && IMPLEMENTABLE_TOKEN_AUTH_METHODS.includes(grantedMethod)
          ? grantedMethod
          : authMethod,
    } satisfies OAuthClientRegistration;
  });
};

export function buildAuthorizationUrl(input: {
  readonly discovery: OAuthDiscovery;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly scope?: string;
  /** Google Web application clients require `access_type=offline` for refresh tokens. */
  readonly accessType?: "offline";
}): string {
  const url = new URL(input.discovery.authorizationEndpoint);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  url.searchParams.set("resource", input.resource);
  if (input.scope !== undefined && input.scope.length > 0) {
    url.searchParams.set("scope", input.scope);
  }
  if (input.accessType !== undefined) {
    url.searchParams.set("access_type", input.accessType);
  }
  return url.toString();
}

/** Parses a token response; null when no access token is present. */
function parseOAuthTokenResponse(json: unknown, nowMs: number): OAuthTokenSet | null {
  if (!isRecord(json)) return null;
  const accessToken = stringField(json, "access_token");
  if (accessToken === undefined) return null;
  const rawExpiresIn = json.expires_in;
  const expiresIn =
    typeof rawExpiresIn === "number"
      ? rawExpiresIn
      : typeof rawExpiresIn === "string" && rawExpiresIn.trim().length > 0
        ? Number(rawExpiresIn)
        : Number.NaN;
  const refreshToken = stringField(json, "refresh_token");
  return {
    accessToken,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(Number.isFinite(expiresIn) && expiresIn > 0
      ? { expiresAtMs: nowMs + expiresIn * 1000 }
      : {}),
  };
}

const tokenRequest = (
  reader: McpConnectorOAuthClient,
  tokenEndpoint: string,
  form: URLSearchParams,
) =>
  fetchJson(tokenEndpoint, {
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(reader.authMethod === "client_secret_basic" && reader.clientSecret !== undefined
        ? {
            authorization: `Basic ${Buffer.from(`${reader.clientId}:${reader.clientSecret}`).toString("base64")}`,
          }
        : {}),
    },
    body: form.toString(),
  });

type McpConnectorOAuthClient = Pick<OAuthClientRegistration, "clientId" | "authMethod"> & {
  readonly clientSecret?: string;
};

const clientAuthParams = (client: McpConnectorOAuthClient): Array<[string, string]> => {
  if (client.authMethod === "client_secret_basic") return [];
  return [
    ["client_id", client.clientId],
    ...(client.authMethod === "client_secret_post" && client.clientSecret !== undefined
      ? [["client_secret", client.clientSecret] as [string, string]]
      : []),
  ];
};

/** Exchanges an authorization code for tokens. */
export const exchangeAuthorizationCode = (input: {
  readonly tokenEndpoint: string;
  readonly client: McpConnectorOAuthClient;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly resource: string;
  readonly nowMs: number;
}) =>
  Effect.gen(function* () {
    const form = new URLSearchParams([
      ["grant_type", "authorization_code"],
      ["code", input.code],
      ["code_verifier", input.codeVerifier],
      ["redirect_uri", input.redirectUri],
      ["resource", input.resource],
      ...clientAuthParams(input.client),
    ]);
    const { json } = yield* tokenRequest(input.client, input.tokenEndpoint, form);
    const tokens = parseOAuthTokenResponse(json, input.nowMs);
    if (tokens === null) return yield* Effect.fail(fail("token response had no access token"));
    return tokens;
  });

/** Refreshes an access token; a missing new refresh token keeps the old one. */
export const refreshOAuthToken = (input: {
  readonly tokenEndpoint: string;
  readonly client: McpConnectorOAuthClient;
  readonly refreshToken: string;
  readonly resource: string;
  readonly nowMs: number;
}) =>
  Effect.gen(function* () {
    const form = new URLSearchParams([
      ["grant_type", "refresh_token"],
      ["refresh_token", input.refreshToken],
      ["resource", input.resource],
      ...clientAuthParams(input.client),
    ]);
    const { json } = yield* tokenRequest(input.client, input.tokenEndpoint, form);
    const tokens = parseOAuthTokenResponse(json, input.nowMs);
    if (tokens === null) return yield* Effect.fail(fail("refresh response had no access token"));
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? input.refreshToken,
      ...(tokens.expiresAtMs === undefined ? {} : { expiresAtMs: tokens.expiresAtMs }),
    } satisfies OAuthTokenSet;
  });
