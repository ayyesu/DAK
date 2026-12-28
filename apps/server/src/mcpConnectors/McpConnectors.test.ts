// @effect-diagnostics nodeBuiltinImport:off - The OAuth callback test drives a real loopback HTTP request.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as NodeHttp from "node:http";

import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpConnectors from "./McpConnectors.ts";
import * as injection from "./injection.ts";
import * as oauth from "./oauth.ts";

const makeSecretStore = () => {
  const values = new Map<string, Uint8Array>();
  return Layer.mock(ServerSecretStore.ServerSecretStore)({
    get: (name) => Effect.succeed(Option.fromUndefinedOr(values.get(name))),
    set: (name, value) => Effect.sync(() => void values.set(name, value)),
    remove: (name) => Effect.sync(() => void values.delete(name)),
  });
};

/** Answers every MCP handshake with a plain JSON-RPC result, or the given status. */
const makeHttpClient = (
  status = 200,
  seenAuthorization?: Array<string | undefined>,
  seenContentType?: Array<string | undefined>,
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        seenAuthorization?.push(request.headers.authorization);
        seenContentType?.push(request.headers["content-type"]);
      }).pipe(
        Effect.as(
          HttpClientResponse.fromWeb(
            request,
            status === 200
              ? Response.json({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } })
              : new Response("", { status }),
          ),
        ),
      ),
    ),
  );

const layerFor = (
  status = 200,
  seenAuthorization?: Array<string | undefined>,
  seenContentType?: Array<string | undefined>,
) =>
  McpConnectors.make.pipe(
    Effect.map((service) => service),
    Layer.effect(McpConnectors.McpConnectors),
    Layer.provide(makeSecretStore()),
    Layer.provide(makeHttpClient(status, seenAuthorization, seenContentType)),
    Layer.provide(NodeCrypto.layer),
  );

/** Router fake for one MCP authorization server rooted on the loopback test host. */
const makeOAuthHttpClient = (seen: Array<string>, style: OAuthServerStyle = "legacy") =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, routeOAuthRequest(request, seen, style))),
    ),
  );

/**
 * `standard` mirrors a server that publishes only RFC 8414 metadata (as DAK's own
 * `/mcp` does) and names scopes on the resource; `legacy` is the OIDC-only server.
 */
type OAuthServerStyle = "legacy" | "standard";

const routeOAuthRequest = (
  request: HttpClientRequest.HttpClientRequest,
  seen: Array<string>,
  style: OAuthServerStyle = "legacy",
): Response => {
  const url = new URL(String(request.url));
  seen.push(`${request.method} ${url.pathname}`);
  const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...extraHeaders },
    });
  if (url.pathname === "/mcp") {
    return request.headers.authorization === "Bearer access-1"
      ? json({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } })
      : new Response("", {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="http://127.0.0.1:9/.well-known/oauth-protected-resource",error="invalid_token"',
          },
        });
  }
  if (url.pathname === "/.well-known/oauth-protected-resource") {
    return json({
      authorization_servers: ["http://127.0.0.1:9/as"],
      ...(style === "standard"
        ? { scopes_supported: ["orchestration:read", "orchestration:operate"] }
        : {}),
    });
  }
  if (style === "standard" && url.pathname === "/.well-known/oauth-authorization-server/as") {
    return json({
      authorization_endpoint: "http://127.0.0.1:9/as/authorize",
      token_endpoint: "http://127.0.0.1:9/as/token",
      registration_endpoint: "http://127.0.0.1:9/as/register",
      token_endpoint_auth_methods_supported: ["none"],
    });
  }
  if (style === "legacy" && url.pathname === "/as/.well-known/openid-configuration") {
    return json({
      authorization_endpoint: "http://127.0.0.1:9/as/authorize",
      token_endpoint: "http://127.0.0.1:9/as/token",
      registration_endpoint: "http://127.0.0.1:9/as/register",
      token_endpoint_auth_methods_supported: ["none"],
    });
  }
  if (url.pathname === "/as/register") return json({ client_id: "dak-client" });
  if (url.pathname === "/as/token") {
    return json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 });
  }
  return new Response("", { status: 404 });
};

const layerForOAuth = (seen: Array<string>, style: OAuthServerStyle = "legacy") =>
  McpConnectors.make.pipe(
    Effect.map((service) => service),
    Layer.effect(McpConnectors.McpConnectors),
    Layer.provide(makeSecretStore()),
    Layer.provide(makeOAuthHttpClient(seen, style)),
    Layer.provide(NodeCrypto.layer),
  );

// Loopback http skips the DNS guard, so these tests never touch the network.
const LOCAL = "http://127.0.0.1:9/mcp";

describe("McpConnectors", () => {
  it.effect("connects a server and lists it", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const { connector } = yield* connectors.connect({ url: LOCAL, name: "Local" });
      assert.strictEqual(connector.status, "connected");
      assert.strictEqual(connector.transport, "local-http");
      const listed = yield* connectors.list;
      assert.strictEqual(listed.connectors.length, 1);
      assert.strictEqual(listed.checking, false);
    }).pipe(Effect.provide(layerFor())),
  );

  it.effect("sends connector requests as JSON, not the octet-stream body default", () =>
    Effect.gen(function* () {
      const seenContentType: Array<string | undefined> = [];
      yield* Effect.gen(function* () {
        const connectors = yield* McpConnectors.McpConnectors;
        yield* connectors.connect({ url: LOCAL, name: "Local" });
      }).pipe(Effect.provide(layerFor(200, undefined, seenContentType)));
      // Real MCP servers answer 415 to an octet-stream body; the mock above
      // accepted anything, which is how this shipped.
      assert.isTrue(seenContentType.length > 0);
      assert.isTrue(seenContentType.every((value) => value === "application/json"));
    }),
  );

  it.effect("returns one row when the same URL is connected concurrently", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const results = yield* Effect.all(
        [connectors.connect({ url: LOCAL }), connectors.connect({ url: LOCAL })],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(results[0].connector.connectorId, results[1].connector.connectorId);
      assert.strictEqual((yield* connectors.list).connectors.length, 1);
    }).pipe(Effect.provide(layerFor())),
  );

  it.effect("keeps server names unique and short for long identical display names", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const name = "A very long connector display name that keeps going";
      const a = yield* connectors.connect({ url: "http://127.0.0.1:9/a", name });
      const b = yield* connectors.connect({ url: "http://127.0.0.1:9/b", name });
      assert.notStrictEqual(a.connector.serverName, b.connector.serverName);
      assert.isAtMost(a.connector.serverName.length, 37);
      assert.isAtMost(b.connector.serverName.length, 37);
      assert.match(a.connector.connectorId, /^[a-z0-9_]+-[0-9a-f]{12}$/);
    }).pipe(Effect.provide(layerFor())),
  );

  it.effect("rejects a server that needs a sign-in and does not save it", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const failure = yield* connectors.connect({ url: LOCAL }).pipe(Effect.flip);
      assert.strictEqual(failure.reason, "sign-in-required");
      assert.strictEqual((yield* connectors.list).connectors.length, 0);
    }).pipe(Effect.provide(layerFor(401))),
  );

  it.effect("sends the stored bearer token on probe and forward without returning it", () =>
    Effect.gen(function* () {
      const seenAuthorization: Array<string | undefined> = [];
      yield* Effect.gen(function* () {
        const connectors = yield* McpConnectors.McpConnectors;
        const { connector } = yield* connectors.connect({
          url: LOCAL,
          name: "OpenConnector",
          authorizationToken: "runtime-token-1",
        });
        assert.strictEqual(connector.status, "connected");
        assert.isFalse(JSON.stringify(connector).includes("runtime-token-1"));
        const listed = yield* connectors.list;
        assert.isFalse(JSON.stringify(listed).includes("runtime-token-1"));

        yield* connectors.forward({
          connectorId: connector.connectorId,
          method: "POST",
          // A provider-supplied credential must never override DAK's own.
          headers: { authorization: "Bearer provider-token", "content-type": "application/json" },
          body: new TextEncoder().encode(
            JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
          ),
        });
      }).pipe(Effect.provide(layerFor(200, seenAuthorization)));
      assert.isTrue(seenAuthorization.length >= 2);
      assert.isTrue(seenAuthorization.every((value) => value === "Bearer runtime-token-1"));
    }),
  );

  it.effect("connects an OAuth preset through discovery, registration, and callback", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        const connectors = yield* McpConnectors.McpConnectors;
        const started = yield* connectors.connect({ presetId: "github", url: LOCAL });
        assert.strictEqual(started.connector.status, "needs-sign-in");
        const authorizationUrl = started.authorizationUrl;
        assert.ok(authorizationUrl);
        if (authorizationUrl === undefined) return;
        const authorize = new URL(authorizationUrl);
        assert.strictEqual(authorize.pathname, "/as/authorize");
        assert.strictEqual(authorize.searchParams.get("client_id"), "dak-client");
        assert.strictEqual(authorize.searchParams.get("code_challenge_method"), "S256");
        const state = authorize.searchParams.get("state");
        const redirectUri = authorize.searchParams.get("redirect_uri");
        assert.ok(state);
        assert.ok(redirectUri);
        if (state === null || redirectUri === null) return;

        const callbackStatus = yield* Effect.promise(
          () =>
            new Promise<number>((resolve, reject) => {
              NodeHttp.get(`${redirectUri}?code=code-1&state=${state}`, (response) => {
                response.resume();
                response.on("end", () => resolve(response.statusCode ?? 0));
              }).on("error", reject);
            }),
        );
        assert.strictEqual(callbackStatus, 200);

        const listed = yield* connectors.list;
        const row = listed.connectors.find(
          (connector) => connector.connectorId === started.connector.connectorId,
        );
        assert.strictEqual(row?.status, "connected");
        assert.isFalse(JSON.stringify(listed).includes("access-1"));
        assert.isFalse(JSON.stringify(listed).includes("refresh-1"));
      }).pipe(Effect.provide(layerForOAuth(seen)));
      assert.isTrue(seen.includes("POST /as/register"));
      assert.isTrue(seen.includes("POST /as/token"));
    }),
  );

  it.effect(
    "signs in to a server that only publishes RFC 8414 metadata and asks for its scopes",
    () =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        yield* Effect.gen(function* () {
          const connectors = yield* McpConnectors.McpConnectors;
          const started = yield* connectors.connect({ url: LOCAL, name: "Standard" });
          assert.strictEqual(started.connector.status, "needs-sign-in");
          assert.ok(started.authorizationUrl);
          const authorize = new URL(started.authorizationUrl ?? "http://invalid");
          assert.strictEqual(authorize.pathname, "/as/authorize");
          assert.strictEqual(
            authorize.searchParams.get("scope"),
            "orchestration:read orchestration:operate",
          );
        }).pipe(Effect.provide(layerForOAuth(seen, "standard")));
        assert.isTrue(seen.includes("GET /.well-known/oauth-authorization-server/as"));
      }),
  );

  it.effect("sends no scope when the server names none", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        const connectors = yield* McpConnectors.McpConnectors;
        const started = yield* connectors.connect({ url: LOCAL, name: "Legacy" });
        const authorize = new URL(started.authorizationUrl ?? "http://invalid");
        assert.isFalse(authorize.searchParams.has("scope"));
      }).pipe(Effect.provide(layerForOAuth(seen)));
    }),
  );

  it("lists authorization-server metadata locations in MCP spec order", () => {
    assert.deepEqual(oauth.authorizationServerMetadataUrls("https://auth.example.com"), [
      "https://auth.example.com/.well-known/oauth-authorization-server",
      "https://auth.example.com/.well-known/openid-configuration",
    ]);
    assert.deepEqual(oauth.authorizationServerMetadataUrls("https://example.com/tenant1/"), [
      "https://example.com/.well-known/oauth-authorization-server/tenant1",
      "https://example.com/.well-known/openid-configuration/tenant1",
      "https://example.com/tenant1/.well-known/openid-configuration",
    ]);
  });

  it.effect("parses gateway service lists tolerantly", () =>
    Effect.sync(() => {
      assert.deepEqual(
        McpConnectors.parseGatewayServices({
          data: [
            { service: "github", name: "GitHub", connected: true },
            { id: "slack", status: "available" },
            { service: "github", connected: false },
            { nope: true },
            "junk",
          ],
        }),
        [
          { serviceId: "github", name: "GitHub", connected: true },
          { serviceId: "slack", name: "slack", connected: false },
        ],
      );
      assert.deepEqual(McpConnectors.parseGatewayServices(null), []);
      assert.deepEqual(
        McpConnectors.parseGatewayServices({ data: { apps: [{ appId: "neon" }] } }),
        [{ serviceId: "neon", name: "neon", connected: false }],
      );
    }),
  );

  it.effect("builds a loopback-only local gateway command and parses tunnel URLs", () =>
    Effect.sync(() => {
      const args = McpConnectors.localGatewayDockerRunArgs({
        encryptionKey: "enc-key",
        runtimeToken: "rt-1",
      });
      assert.isTrue(args.includes("127.0.0.1:3000:3000"));
      assert.isTrue(args.includes(McpConnectors.LOCAL_GATEWAY_IMAGE));
      assert.isTrue(args.includes("OOMOL_CONNECT_RUNTIME_TOKEN=rt-1"));
      assert.strictEqual(
        McpConnectors.parseCloudflareTunnelUrl(
          "INF ready https://brave-fox-42.trycloudflare.com ready",
        ),
        "https://brave-fox-42.trycloudflare.com",
      );
      assert.strictEqual(McpConnectors.parseCloudflareTunnelUrl("no url here"), null);
      assert.strictEqual(
        McpConnectors.localGatewayHealthUrl("http://127.0.0.1:3000/mcp"),
        "http://127.0.0.1:3000/health",
      );
    }),
  );

  it.effect("disconnect removes the connector from the injection snapshot", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const { connector } = yield* connectors.connect({ url: LOCAL });
      yield* connectors.disconnect({ connectorId: connector.connectorId });
      assert.strictEqual((yield* connectors.list).connectors.length, 0);
    }).pipe(Effect.provide(layerFor())),
  );
});

describe("connector injection snapshot", () => {
  it("is empty without a provider session", () => {
    injection.setConnectedConnectors([{ connectorId: "x-1", serverName: "x_connector" }]);
    try {
      assert.deepEqual(injection.connectorMcpServers("thread-without-session" as never), []);
    } finally {
      injection.setConnectedConnectors([]);
    }
  });
});
