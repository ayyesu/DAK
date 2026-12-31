import { McpConnectorError, type McpConnector, type McpConnectorPreset } from "@dak/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  checkCustomUrl,
  connectFailureMessage,
  connectorDisplayUrl,
  connectorImageUrl,
  connectorLogoKey,
  connectorStatusPresentation,
  describeConnectorProviders,
  gatewayConsoleUrl,
  groupPresets,
  POPULAR_MCP_SERVICES,
  planAccountMcpApply,
  shouldPollConnectors,
} from "./McpConnectorsSettings.logic";

const preset = (presetId: string, auth: "none" | "oauth", url = `https://${presetId}.test/mcp`) =>
  ({ presetId, name: presetId, url, auth }) as McpConnectorPreset;

const connector = (overrides: Partial<McpConnector>): McpConnector => ({
  connectorId: "c-1",
  presetId: null,
  name: "C",
  serverName: "c_connector",
  transport: "remote-http",
  url: "https://c.test/mcp",
  origin: "https://c.test",
  auth: "none",
  status: "connected",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("groupPresets", () => {
  const presets = [preset("a", "none"), preset("b", "oauth"), preset("c", "oauth")];

  it("offers every open preset, including OAuth ones that sign in via browser", () => {
    const groups = groupPresets(presets, []);
    expect(groups.available.map((p) => p.presetId)).toEqual(["a", "b", "c"]);
    expect(groups.needsSignIn).toEqual([]);
  });

  it("hides a preset that is already connected, by id or by URL", () => {
    // The fixture connector's default URL is c.test, so c hides by URL too.
    const byId = groupPresets(presets, [connector({ presetId: "a" })]);
    expect(byId.available.map((p) => p.presetId)).toEqual(["b"]);
    const byUrl = groupPresets(presets, [connector({ url: "https://b.test/mcp" })]);
    expect(byUrl.available.map((p) => p.presetId)).toEqual(["a", "c"]);
  });
});

describe("checkCustomUrl", () => {
  it("stays quiet while the field is empty", () => {
    expect(checkCustomUrl("  ")).toEqual({ kind: "empty" });
  });

  it("explains each rejection in plain language", () => {
    expect(checkCustomUrl("mcp.example.com")).toMatchObject({ kind: "invalid" });
    expect(checkCustomUrl("http://example.com/mcp")).toMatchObject({
      kind: "invalid",
      message: expect.stringContaining("https://"),
    });
    expect(checkCustomUrl("https://u:p@example.com")).toMatchObject({
      kind: "invalid",
      message: expect.stringContaining("username"),
    });
  });

  it("accepts https and loopback http", () => {
    expect(checkCustomUrl("https://mcp.example.com/mcp")).toMatchObject({ kind: "valid" });
    expect(checkCustomUrl("http://localhost:8787/mcp")).toMatchObject({ kind: "valid" });
  });
});

describe("connectorImageUrl", () => {
  it("prefers the server-declared http(s) logo", () => {
    expect(
      connectorImageUrl("https://mcp.example.com/mcp", "https://cdn.example.com/icon.png"),
    ).toBe("https://cdn.example.com/icon.png");
  });

  it("ignores non-http declared logos and falls back to the origin favicon", () => {
    expect(connectorImageUrl("https://mcp.example.com/mcp", "data:image/png;base64,xxx")).toBe(
      "https://mcp.example.com/favicon.ico",
    );
    expect(connectorImageUrl("https://mcp.example.com/mcp")).toBe(
      "https://mcp.example.com/favicon.ico",
    );
  });

  it("keeps loopback http origins and returns undefined for unusable URLs", () => {
    expect(connectorImageUrl("http://127.0.0.1:9/mcp")).toBe("http://127.0.0.1:9/favicon.ico");
    expect(connectorImageUrl("not a url")).toBeUndefined();
  });
});

describe("presentation helpers", () => {
  it("labels every status and explains the ones that need action", () => {
    expect(connectorStatusPresentation("connected").hint).toBeNull();
    expect(connectorStatusPresentation("unreachable").variant).toBe("warning");
    expect(connectorStatusPresentation("needs-sign-in").hint).toContain("browser");
  });

  it("shows host and path without scheme", () => {
    expect(connectorDisplayUrl("https://mcp.example.com/")).toBe("mcp.example.com");
    expect(connectorDisplayUrl("https://mcp.example.com/v1/mcp")).toBe("mcp.example.com/v1/mcp");
  });

  it("prefers the server's own message for a failed connect", () => {
    expect(connectFailureMessage(new McpConnectorError({ reason: "limit" }))).toContain("maximum");
    expect(connectFailureMessage("boom")).toBe("Could not connect. Try again.");
  });

  it("names providers in a sentence", () => {
    expect(describeConnectorProviders({ a: "Claude", b: "Codex", c: "Muse" })).toBe(
      "Claude, Codex and Muse",
    );
    expect(describeConnectorProviders({ a: "Claude" })).toBe("Claude");
  });

  it("maps presets and known vendor hosts to brand logo keys", () => {
    expect(connectorLogoKey("github", "https://example.test/mcp")).toBe("github");
    expect(connectorLogoKey(null, "https://api.githubcopilot.com/mcp/")).toBe("github");
    expect(connectorLogoKey(null, "https://mcp.supabase.com/mcp")).toBe("supabase");
    expect(connectorLogoKey("context7", "https://mcp.context7.com/mcp")).toBe("context7");
    expect(connectorLogoKey(null, "https://mcp.example.com/mcp")).toBeNull();
    expect(connectorLogoKey(null, "not a url")).toBeNull();
  });

  it("plans an account MCP apply without duplicating connected servers", () => {
    const presets = [preset("a", "none"), preset("b", "oauth"), preset("c", "none")];
    const plan = planAccountMcpApply(["a", "b", "c", "gone"], presets, [
      connector({ presetId: "c" }),
    ]);
    expect(plan.toConnect.map((p) => p.presetId)).toEqual(["a", "b"]);
    expect(plan.awaitingSignIn).toEqual([]);
    expect(plan.alreadyConnected).toBe(1);
  });

  it("maps popular services to logo keys and derives the gateway console URL", () => {
    expect(POPULAR_MCP_SERVICES.map((s) => s.serviceId)).toContain("github");
    expect(connectorLogoKey("slack", "")).toBe("slack");
    expect(connectorLogoKey("gmail", "")).toBe("gmail");
    expect(connectorLogoKey(null, "https://mail.google.com/mail/u/0/")).toBe("gmail");
    expect(gatewayConsoleUrl("http://localhost:3000/mcp")).toBe("http://localhost:3000/");
    expect(gatewayConsoleUrl("https://oc.example.com/mcp?x=1")).toBe("https://oc.example.com/");
    expect(gatewayConsoleUrl("not a url")).toBeNull();
  });

  it("polls only while the server reports a health pass in flight", () => {
    expect(shouldPollConnectors(null)).toBe(false);
    expect(
      shouldPollConnectors({ connectors: [], presets: [], remaining: 30, checking: true }),
    ).toBe(true);
    expect(
      shouldPollConnectors({ connectors: [], presets: [], remaining: 30, checking: false }),
    ).toBe(false);
  });
});
