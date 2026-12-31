import {
  MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
  MCP_CONNECTOR_FORWARD_TIMEOUT_MS,
  MCP_CONNECTOR_HANDSHAKE_TIMEOUT_MS,
} from "@dak/shared/mcpConnectors";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";

import { outboundFetch, OutboundBlockedError, type OutboundBlockedReason } from "./outbound.ts";

/** Largest provider request this proxy will read before refusing it. */
export const MCP_CONNECTOR_MAX_REQUEST_BYTES = 1024 * 1024;
/** Largest upstream response this proxy will buffer; SSE included. */
const MCP_CONNECTOR_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Request headers a provider may send through to the connector's server. */
const FORWARDED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
] as const;

/** Response headers returned to the provider; everything else stays ours. */
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
] as const;

const MCP_ACCEPT = "application/json, text/event-stream";

const PROBE_PROTOCOL_VERSION = "2025-06-18";

const textDecoder = new TextDecoder();
const utf8 = (bytes: Uint8Array): string => textDecoder.decode(bytes);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export type ForwardOutcome =
  | {
      readonly kind: "pass";
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: Uint8Array;
    }
  /** The upstream demands credentials this environment does not hold yet. */
  | { readonly kind: "auth-required" }
  /** The request never produced an answer worth passing through. */
  | { readonly kind: "blocked"; readonly error: OutboundBlockedError };

export interface ForwardRequest {
  /** Normalized connector URL. */
  readonly url: string;
  readonly method: "POST" | "DELETE";
  /** Already-whitelisted provider headers; DAK's own credential is never among them. */
  readonly headers: Readonly<Record<string, string>>;
  /** Bearer token DAK holds for this connector (for example an OpenConnector runtime token). */
  readonly authorizationToken?: string;
  readonly body?: Uint8Array;
}

const pickHeaders = (
  source: Readonly<Record<string, string>>,
  names: readonly string[],
): Record<string, string> => {
  const picked: Record<string, string> = {};
  for (const name of names) {
    const value = source[name];
    if (value !== undefined) picked[name] = value;
  }
  return picked;
};

const isToolCall = (message: unknown): boolean =>
  isRecord(message) && message.method === "tools/call";

/**
 * Only a tool call may run for minutes. Every other exchange is a handshake or
 * a listing, so a dead host fails a provider's startup in seconds.
 */
const forwardTimeoutMs = (body: Uint8Array | undefined): number => {
  if (body === undefined) return MCP_CONNECTOR_HANDSHAKE_TIMEOUT_MS;
  try {
    const parsed: unknown = JSON.parse(utf8(body));
    const longRunning = Array.isArray(parsed) ? parsed.some(isToolCall) : isToolCall(parsed);
    return longRunning ? MCP_CONNECTOR_FORWARD_TIMEOUT_MS : MCP_CONNECTOR_HANDSHAKE_TIMEOUT_MS;
  } catch {
    return MCP_CONNECTOR_HANDSHAKE_TIMEOUT_MS;
  }
};

/**
 * Forwards one provider JSON-RPC exchange. Response bodies pass through with
 * their original content type, so a provider that speaks SSE still speaks SSE;
 * only auth and transport failures are rewritten.
 */
export const forward: (
  request: ForwardRequest,
) => Effect.Effect<ForwardOutcome, never, HttpClient.HttpClient> = Effect.fn(
  "mcpConnectors.forward",
)(function* (request: ForwardRequest) {
  const outcome = yield* outboundFetch({
    url: request.url,
    method: request.method,
    headers: {
      accept: MCP_ACCEPT,
      ...pickHeaders(request.headers, FORWARDED_REQUEST_HEADERS),
      // Applied last so a provider-supplied credential can never override it.
      ...(request.authorizationToken === undefined
        ? {}
        : { authorization: `Bearer ${request.authorizationToken}` }),
    },
    ...(request.body === undefined ? {} : { body: request.body }),
    timeoutMs: forwardTimeoutMs(request.body),
    maxResponseBytes: MCP_CONNECTOR_MAX_RESPONSE_BYTES,
  }).pipe(
    Effect.map((response) => ({ ok: true as const, response })),
    Effect.catch((error) =>
      Effect.succeed({
        ok: false as const,
        error:
          error instanceof OutboundBlockedError
            ? error
            : new OutboundBlockedError({ reason: "network" }),
      }),
    ),
  );
  if (!outcome.ok) return { kind: "blocked", error: outcome.error } as const;
  const response = outcome.response;
  // Only 401 means the credential is missing or expired. A 403 on a forwarded
  // call is usually that one tool being off limits; it passes through to the
  // provider instead of marking the whole connector signed out.
  if (response.status === 401) return { kind: "auth-required" } as const;
  return {
    kind: "pass",
    status: response.status,
    headers: pickHeaders(response.headers, FORWARDED_RESPONSE_HEADERS),
    body: response.body,
  } as const;
});

/** Whitelists the provider's headers for a forward; the bearer stays behind. */
export const providerForwardHeaders = (
  headers: Readonly<Record<string, string | undefined>>,
): Record<string, string> => {
  const source: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) source[name.toLowerCase()] = value;
  }
  return pickHeaders(source, FORWARDED_REQUEST_HEADERS);
};

export type ProbeOutcome =
  | {
      readonly kind: "open";
      readonly tools?: ReadonlyArray<string>;
      /** The server's self-reported name from its initialize result. */
      readonly serverName?: string;
      /** Absolute http(s) URL of the server's declared icon, when usable. */
      readonly logoUrl?: string;
    }
  | { readonly kind: "needs-sign-in" }
  | { readonly kind: "unreachable"; readonly detail: string }
  | { readonly kind: "invalid"; readonly detail: string };

const probeErrorDetail = (error: OutboundBlockedError): string => {
  switch (error.reason) {
    case "timeout":
      return "timed out";
    case "local-address":
      return "the address is on a local network";
    case "redirect":
      return "the server redirected the request";
    case "invalid-url":
      return error.detail ?? "the URL is not usable";
    case "response-too-large":
      return "the response was too large";
    case "network":
      return error.detail ?? "could not connect";
  }
};

/** Every JSON-RPC message an SSE body carried, in arrival order. */
const parseSseData = (body: Uint8Array): unknown[] => {
  const messages: unknown[] = [];
  for (const rawEvent of utf8(body).split(/\r?\n\r?\n/u)) {
    const data = rawEvent
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trimStart())
      .join("\n");
    if (data.length === 0) continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      // A keep-alive or comment frame; not an answer.
    }
  }
  return messages;
};

const initializeBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: PROBE_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "dak", version: "1.0.0" },
  },
});

const initializedNotificationBody = JSON.stringify({
  jsonrpc: "2.0",
  method: "notifications/initialized",
});

const parseToolPage = (
  status: number,
  contentType: string,
  body: Uint8Array,
  requestId: number,
): { readonly names: ReadonlyArray<string>; readonly nextCursor?: string } | undefined => {
  if (status < 200 || status >= 300) return undefined;
  const messages = contentType.includes("text/event-stream")
    ? parseSseData(body)
    : (() => {
        try {
          return [JSON.parse(utf8(body)) as unknown];
        } catch {
          return [] as unknown[];
        }
      })();
  for (const message of messages) {
    if (!isRecord(message) || message.id !== requestId || !isRecord(message.result)) continue;
    const tools = message.result.tools;
    if (!Array.isArray(tools)) return undefined;
    const names = tools.flatMap((tool) =>
      isRecord(tool) && typeof tool.name === "string" && tool.name.length > 0 ? [tool.name] : [],
    );
    const nextCursor = message.result.nextCursor;
    return {
      names,
      ...(typeof nextCursor === "string" && nextCursor.length > 0 ? { nextCursor } : {}),
    };
  }
  return undefined;
};

const toolsListPageBody = (requestId: number, cursor: string | undefined): string =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: requestId,
    method: "tools/list",
    params: cursor === undefined ? {} : { cursor },
  });

const initializeSucceeded = (status: number, contentType: string, body: Uint8Array): boolean => {
  if (status < 200 || status >= 300) return false;
  if (contentType.includes("text/event-stream")) {
    return parseSseData(body).some(
      (message) => isRecord(message) && message.id === 1 && isRecord(message.result),
    );
  }
  try {
    const parsed: unknown = JSON.parse(utf8(body));
    return isRecord(parsed) && parsed.id === 1 && isRecord(parsed.result);
  } catch {
    return false;
  }
};

/** The `result` of the initialize response, across JSON and buffered SSE. */
const readInitializeResult = (
  body: Uint8Array,
  contentType: string,
): Record<string, unknown> | undefined => {
  let message: unknown;
  if (contentType.includes("text/event-stream")) {
    message = parseSseData(body).find(
      (candidate): candidate is Record<string, unknown> =>
        isRecord(candidate) && candidate.id === 1,
    );
  } else {
    try {
      const parsed: unknown = JSON.parse(utf8(body));
      message = isRecord(parsed) && parsed.id === 1 ? parsed : undefined;
    } catch {
      message = undefined;
    }
  }
  return isRecord(message) && isRecord(message.result) ? message.result : undefined;
};

/**
 * Picks a usable absolute icon URL from MCP `serverInfo.icons`. Data URIs are
 * skipped so a connector document cannot grow unbounded; relative paths resolve
 * against the MCP endpoint.
 */
const detectServerLogoUrl = (
  serverInfo: Record<string, unknown> | undefined,
  mcpUrl: string,
): string | undefined => {
  const icons = serverInfo?.icons;
  if (!Array.isArray(icons)) return undefined;
  for (const icon of icons) {
    if (!isRecord(icon) || typeof icon.src !== "string" || icon.src.trim().length === 0) continue;
    const src = icon.src.trim();
    if (src.startsWith("data:")) continue;
    try {
      const absolute = new URL(src, mcpUrl);
      if (absolute.protocol === "http:" || absolute.protocol === "https:") return absolute.href;
    } catch {
      // Try the next declared icon.
    }
  }
  return undefined;
};

/**
 * One `initialize` round trip: does this URL speak MCP, does it demand a
 * sign-in this environment cannot perform yet, or is it simply not there.
 */
export const probe: (
  url: string,
  authorizationToken?: string,
) => Effect.Effect<ProbeOutcome, never, HttpClient.HttpClient> = Effect.fn("mcpConnectors.probe")(
  function* (url: string, authorizationToken?: string) {
    const outcome = yield* outboundFetch({
      url,
      method: "POST",
      headers: {
        accept: MCP_ACCEPT,
        "content-type": "application/json",
        ...(authorizationToken === undefined
          ? {}
          : { authorization: `Bearer ${authorizationToken}` }),
      },
      body: new TextEncoder().encode(initializeBody),
      timeoutMs: MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
      maxResponseBytes: MCP_CONNECTOR_MAX_RESPONSE_BYTES,
    }).pipe(
      Effect.map((response) => ({ ok: true as const, response })),
      Effect.catch((error) =>
        Effect.succeed({
          ok: false as const,
          error:
            error instanceof OutboundBlockedError
              ? error
              : new OutboundBlockedError({ reason: "network" }),
        }),
      ),
    );
    if (!outcome.ok) {
      return { kind: "unreachable", detail: probeErrorDetail(outcome.error) } as const;
    }
    const response = outcome.response;
    if (response.status === 401 || response.status === 403)
      return { kind: "needs-sign-in" } as const;
    const contentType = response.headers["content-type"] ?? "";
    if (response.status < 200 || response.status >= 300) {
      return { kind: "unreachable", detail: `HTTP ${response.status}` } as const;
    }
    if (!initializeSucceeded(response.status, contentType, response.body)) {
      if (contentType.includes("text/event-stream") || contentType.includes("application/json")) {
        const detail = initializeErrorDetail(response.body, contentType);
        return detail === undefined
          ? ({ kind: "invalid", detail: "the answer was not an initialize result" } as const)
          : ({ kind: "invalid", detail } as const);
      }
      return {
        kind: "invalid",
        detail: `unexpected content type (${contentType || "none"})`,
      } as const;
    }
    const initializeResult = readInitializeResult(response.body, contentType);
    const serverInfo =
      initializeResult !== undefined && isRecord(initializeResult.serverInfo)
        ? initializeResult.serverInfo
        : undefined;
    const detectedServerName =
      typeof serverInfo?.name === "string" && serverInfo.name.trim().length > 0
        ? serverInfo.name.trim().slice(0, 120)
        : undefined;
    const detectedLogoUrl = detectServerLogoUrl(serverInfo, url);
    // Best-effort tools/list gives the UI something real to show; failure must
    // not turn a working connector into an error. Stateless servers never
    // assign a session id, so the notification and listing run with or
    // without one (the header is simply omitted then). Pagination is
    // followed for a bounded number of pages, and the names are capped so a
    // hostile or buggy server cannot bloat every connectors payload.
    const sessionId = response.headers["mcp-session-id"];
    const sessionProbeHeaders = {
      accept: MCP_ACCEPT,
      "content-type": "application/json",
      ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
      "mcp-protocol-version": PROBE_PROTOCOL_VERSION,
      ...(authorizationToken === undefined
        ? {}
        : { authorization: `Bearer ${authorizationToken}` }),
    };
    yield* outboundFetch({
      url,
      method: "POST",
      headers: sessionProbeHeaders,
      body: new TextEncoder().encode(initializedNotificationBody),
      timeoutMs: 3_000,
      maxResponseBytes: MCP_CONNECTOR_MAX_RESPONSE_BYTES,
    }).pipe(Effect.ignore);
    let tools: ReadonlyArray<string> | undefined;
    {
      const collected: Array<string> = [];
      let cursor: string | undefined;
      let listedAny = false;
      for (let page = 0; page < 5; page += 1) {
        const requestId = 2 + page;
        const body = toolsListPageBody(requestId, cursor);
        const listed = yield* outboundFetch({
          url,
          method: "POST",
          headers: sessionProbeHeaders,
          body: new TextEncoder().encode(body),
          timeoutMs: 10_000,
          maxResponseBytes: MCP_CONNECTOR_MAX_RESPONSE_BYTES,
        }).pipe(Effect.option);
        if (listed._tag !== "Some") break;
        const parsed = parseToolPage(
          listed.value.status,
          listed.value.headers["content-type"] ?? "",
          listed.value.body,
          requestId,
        );
        if (parsed === undefined) break;
        listedAny = true;
        collected.push(...parsed.names);
        cursor = parsed.nextCursor;
        if (cursor === undefined) break;
      }
      if (listedAny) tools = collected.slice(0, 200);
    }
    // Ending the probe session keeps a well-behaved server from holding one open
    // per health check; a server that never assigned a session ignores this.
    if (sessionId !== undefined) {
      yield* outboundFetch({
        url,
        method: "DELETE",
        headers: {
          "mcp-session-id": sessionId,
          ...(authorizationToken === undefined
            ? {}
            : { authorization: `Bearer ${authorizationToken}` }),
        },
        timeoutMs: MCP_CONNECTOR_CONNECT_TIMEOUT_MS,
        maxResponseBytes: MCP_CONNECTOR_MAX_RESPONSE_BYTES,
      }).pipe(Effect.ignore);
    }
    return {
      kind: "open",
      ...(tools === undefined ? {} : { tools }),
      ...(detectedServerName === undefined ? {} : { serverName: detectedServerName }),
      ...(detectedLogoUrl === undefined ? {} : { logoUrl: detectedLogoUrl }),
    } as const;
  },
);

const initializeErrorDetail = (body: Uint8Array, contentType: string): string | undefined => {
  const message = (value: unknown): string | undefined =>
    isRecord(value) && isRecord(value.error) && typeof value.error.message === "string"
      ? value.error.message
      : undefined;
  if (contentType.includes("text/event-stream")) {
    for (const candidate of parseSseData(body)) {
      const detail = message(candidate);
      if (detail !== undefined) return detail;
    }
    return undefined;
  }
  try {
    return message(JSON.parse(utf8(body)));
  } catch {
    return undefined;
  }
};

/** JSON-RPC error code families this proxy invents; providers surface the message. */
export const connectorProxyErrorCode = (reason: OutboundBlockedReason | "sign-in"): number => {
  switch (reason) {
    case "sign-in":
      return -32001;
    case "timeout":
    case "network":
      return -32002;
    case "invalid-url":
    case "local-address":
    case "redirect":
      return -32003;
    case "response-too-large":
      return -32004;
  }
};

/** The `id` of a provider JSON-RPC request, or undefined when none applies. */
export const jsonRpcRequestId = (body: Uint8Array | undefined): unknown => {
  if (body === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(utf8(body));
    return isRecord(parsed) && "id" in parsed ? parsed.id : undefined;
  } catch {
    return undefined;
  }
};
