/**
 * Milestone-0 live baseline for MCP connectors: drives the real service
 * (probe, OAuth-token handling, proxy forward) against a real upstream
 * instead of the mock HttpClient the unit suite uses. The unit suite answers
 * every handshake with canned JSON, which is how connector breakage against
 * real servers (SSE framing, session ids, vendor auth quirks) shipped unseen.
 *
 *   DAK_LIVE_MCP_CONNECTORS=1 vp test run src/mcpConnectors/McpConnectors.live.test.ts
 *
 * Default target is the no-auth Context7 preset; `DAK_LIVE_MCP_URL` points it
 * at another no-auth server. OAuth presets (GitHub, Linear, ...) need an
 * interactive browser sign-in and stay a manual checklist item: connect from
 * Settings, complete sign-in, confirm status flips to connected, then confirm
 * the agent can call a tool in a new thread.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";

import { MCP_CONNECTOR_PRESETS } from "@dak/shared/mcpConnectors";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpConnectors from "./McpConnectors.ts";

const LIVE_URL = process.env.DAK_LIVE_MCP_URL ?? "https://mcp.context7.com/mcp";
const enabled = process.env.DAK_LIVE_MCP_CONNECTORS === "1";

const makeSecretStore = () => {
  const values = new Map<string, Uint8Array>();
  return Layer.mock(ServerSecretStore.ServerSecretStore)({
    get: (name) => Effect.succeed(Option.fromUndefinedOr(values.get(name))),
    set: (name, value) => Effect.sync(() => void values.set(name, value)),
    remove: (name) => Effect.sync(() => void values.delete(name)),
  });
};

const liveLayer = McpConnectors.make.pipe(
  Effect.map((service) => service),
  Layer.effect(McpConnectors.McpConnectors),
  Layer.provide(makeSecretStore()),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(NodeCrypto.layer),
);

const rpcBody = (method: string, id: number, params?: unknown) =>
  new TextEncoder().encode(
    JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }),
  );

const forwardHeaders = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
} as const;

describe.runIf(enabled)("McpConnectors live baseline", () => {
  it.effect("connects a real no-auth server and lists it connected", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const { connector } = yield* connectors.connect({ url: LIVE_URL, name: "LiveBaseline" });
      assert.strictEqual(connector.status, "connected");
      const listed = yield* connectors.list;
      assert.strictEqual(listed.connectors.length, 1);
      assert.strictEqual(listed.connectors[0]?.status, "connected");
    }).pipe(Effect.provide(liveLayer)),
  );

  it.effect("forwards initialize and tools/list through the connector proxy", () =>
    Effect.gen(function* () {
      const connectors = yield* McpConnectors.McpConnectors;
      const { connector } = yield* connectors.connect({ url: LIVE_URL, name: "LiveBaseline" });

      const initialize = yield* connectors.forward({
        connectorId: connector.connectorId,
        method: "POST",
        headers: forwardHeaders,
        body: rpcBody("initialize", 1, {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "dak-live-baseline", version: "0" },
        }),
      });
      assert.strictEqual(initialize.kind, "pass");
      if (initialize.kind !== "pass") return;
      assert.strictEqual(initialize.status, 200);
      const initText = new TextDecoder().decode(initialize.body);
      assert.include(initText, "protocolVersion");

      const tools = yield* connectors.forward({
        connectorId: connector.connectorId,
        method: "POST",
        headers: forwardHeaders,
        body: rpcBody("tools/list", 2, {}),
      });
      assert.strictEqual(tools.kind, "pass");
      if (tools.kind !== "pass") return;
      assert.strictEqual(tools.status, 200);
      const toolsText = new TextDecoder().decode(tools.body);
      assert.include(toolsText, '"tools"');
      assert.include(toolsText, '"name"');
    }).pipe(Effect.provide(liveLayer)),
  );
});

/**
 * Classification of every preset against its live endpoint, from the Dec 2026
 * audit. `connected` needs no sign-in (Context7). `oauth-url` servers accept
 * dynamic client registration, so connect returns a browser authorization URL
 * (public PKCE, or confidential where the server requires a secret, e.g.
 * Supabase). `sign-in-required` servers have no registration endpoint
 * (GitHub, Render, Atlassian, Google Workspace): connect must fail with an
 * actionable detail naming the redirect URI to register, unless a static
 * client is configured via `DAK_MCP_OAUTH_CLIENT_ID_<PRESET>` / the Google
 * Workspace setup. Runs only with no static-client env vars set.
 */
const EXPECTED_PRESET_OUTCOMES: Readonly<
  Record<string, "connected" | "oauth-url" | "sign-in-required">
> = {
  context7: "connected",
  supabase: "oauth-url",
  sentry: "oauth-url",
  clickhouse: "oauth-url",
  stripe: "oauth-url",
  cloudflare: "oauth-url",
  linear: "oauth-url",
  vercel: "oauth-url",
  neon: "oauth-url",
  notion: "oauth-url",
  github: "sign-in-required",
  atlassian: "sign-in-required",
  render: "sign-in-required",
  "google-gmail": "sign-in-required",
  "google-calendar": "sign-in-required",
  "google-drive": "sign-in-required",
  "google-docs": "sign-in-required",
  "google-sheets": "sign-in-required",
  "google-slides": "sign-in-required",
  "google-chat": "sign-in-required",
  "google-tasks": "sign-in-required",
  "google-contacts": "sign-in-required",
  "google-classroom": "sign-in-required",
  "google-workspace": "sign-in-required",
};

describe.runIf(enabled)("McpConnectors live preset audit", () => {
  it.effect.each(MCP_CONNECTOR_PRESETS.map((preset) => preset.presetId))(
    "preset %s classification matches its live endpoint",
    (presetId) =>
      Effect.gen(function* () {
        const preset = MCP_CONNECTOR_PRESETS.find((entry) => entry.presetId === presetId);
        assert.ok(preset);
        if (preset === undefined) return;
        const expected = EXPECTED_PRESET_OUTCOMES[preset.presetId];
        const connectors = yield* McpConnectors.McpConnectors;
        const outcome = yield* connectors
          .connect({ presetId: preset.presetId, url: preset.url })
          .pipe(
            Effect.catchTags({
              McpConnectorError: (error) => Effect.succeed({ error }),
            }),
          );
        if (expected === "sign-in-required") {
          assert.isTrue("error" in outcome);
          if (!("error" in outcome)) return;
          assert.strictEqual(outcome.error.reason, "sign-in-required");
          assert.include(outcome.error.detail ?? "", "/mcp-connectors/oauth/callback");
          return;
        }
        if ("error" in outcome) {
          assert.isTrue(
            false,
            `expected ${expected}, got error ${outcome.error.reason}: ${outcome.error.detail ?? ""}`,
          );
          return;
        }
        if (expected === "connected") {
          assert.strictEqual(outcome.connector.status, "connected");
        } else {
          assert.strictEqual(outcome.connector.status, "needs-sign-in");
          assert.ok(outcome.authorizationUrl);
        }
      }).pipe(Effect.provide(liveLayer)),
  );
});
