import * as Schema from "effect/Schema";
import type {
  McpConnector,
  McpConnectorPreset,
  McpConnectorStatus,
  McpConnectorsListResult,
} from "@dak/contracts";
import { McpConnectorError } from "@dak/contracts";

const isMcpConnectorError = Schema.is(McpConnectorError);
import { MCP_CONNECTOR_PROVIDER_LABELS, normalizeMcpConnectorUrl } from "@dak/shared/mcpConnectors";

export interface ConnectorStatusPresentation {
  readonly label: string;
  readonly variant: "success" | "warning" | "error";
  /** One sentence on what the person can do about it, or null when nothing. */
  readonly hint: string | null;
}

export function connectorStatusPresentation(
  status: McpConnectorStatus,
): ConnectorStatusPresentation {
  switch (status) {
    case "connected":
      return { label: "Connected", variant: "success", hint: null };
    case "unreachable":
      return {
        label: "Unreachable",
        variant: "warning",
        hint: "The server did not answer. Agents still try it, and it recovers on its own once it responds.",
      };
    case "needs-sign-in":
      return {
        label: "Needs sign-in",
        variant: "error",
        hint: "Finish the sign-in in your browser, and this turns connected. Agents do not receive it until then.",
      };
  }
}

export interface PresetGroups {
  /** Every open preset; OAuth ones connect through the browser sign-in flow. */
  readonly available: ReadonlyArray<McpConnectorPreset>;
  /** Retained for compatibility; OAuth presets are connectable now. */
  readonly needsSignIn: ReadonlyArray<McpConnectorPreset>;
}

const comparableUrl = (url: string): string => {
  const normalized = normalizeMcpConnectorUrl(url);
  return normalized.ok ? normalized.url : url;
};

/**
 * Splits the catalog into what works now and what waits on sign-in, hiding
 * whatever is already connected so a row never appears twice.
 */
export function groupPresets(
  presets: ReadonlyArray<McpConnectorPreset>,
  connectors: ReadonlyArray<McpConnector>,
): PresetGroups {
  const connectedPresetIds = new Set(connectors.flatMap((c) => (c.presetId ? [c.presetId] : [])));
  const connectedUrls = new Set(connectors.map((c) => comparableUrl(c.url)));
  const open = presets.filter(
    (preset) =>
      !connectedPresetIds.has(preset.presetId) && !connectedUrls.has(comparableUrl(preset.url)),
  );
  return {
    available: open,
    needsSignIn: [],
  };
}

/** Host plus path, without scheme or a lone trailing slash. */
export function connectorDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}

const URL_DRAFT_MESSAGES = {
  empty: null,
  "too-long": "That URL is too long.",
  "not-a-url": "Enter a full URL, like https://mcp.example.com/mcp.",
  "unsupported-scheme":
    "Use an https:// URL. Plain http:// works only for servers on this machine.",
  "credentials-not-allowed": "Remove the username and password from the URL.",
  "missing-hostname": "That URL has no host.",
} as const;

export type CustomUrlCheck =
  | { readonly kind: "empty" }
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "valid"; readonly url: string };

/** Instant feedback before a round trip; the server re-validates everything. */
export function checkCustomUrl(draft: string): CustomUrlCheck {
  const normalized = normalizeMcpConnectorUrl(draft);
  if (normalized.ok) return { kind: "valid", url: normalized.url };
  const message = URL_DRAFT_MESSAGES[normalized.error];
  return message === null ? { kind: "empty" } : { kind: "invalid", message };
}

/** The sentence to show for a failed connect, whatever the failure's shape. */
export function connectFailureMessage(failure: unknown): string {
  if (isMcpConnectorError(failure)) return failure.message;
  if (failure instanceof Error && failure.message.trim().length > 0) return failure.message;
  return "Could not connect. Try again.";
}

/** Names the providers that receive connectors, e.g. "Claude, Codex and Muse". */
export function describeConnectorProviders(
  labels: Readonly<Record<string, string>> = MCP_CONNECTOR_PROVIDER_LABELS,
): string {
  const names = Object.values(labels);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Re-read while the server is still checking statuses; stop once it settles. */
export function shouldPollConnectors(data: McpConnectorsListResult | null): boolean {
  return data?.checking === true;
}

const GOOGLE_PRESET_ICON_KEY: Readonly<Record<string, string>> = {
  "google-gmail": "gmail",
  "google-calendar": "googlecalendar",
  "google-drive": "googledrive",
  "google-docs": "googledocs",
  "google-sheets": "googlesheets",
  "google-slides": "googleslides",
  "google-chat": "googlechat",
  "google-tasks": "googletasks",
  "google-contacts": "google",
  "google-classroom": "googleclassroom",
  "google-workspace": "google",
};

/**
 * Brand key for a connector's logo, from its catalog preset id first and its
 * hostname second, so custom servers on a known vendor's domain still get
 * the vendor mark. Unknown servers return null and render a letter tile.
 */
export function connectorLogoKey(presetId: string | null, url: string): string | null {
  if (presetId !== null) {
    const google = GOOGLE_PRESET_ICON_KEY[presetId];
    if (google) return google;
    if (KNOWN_LOGO_KEYS.has(presetId)) return presetId;
  }
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [preset, key] of Object.entries(GOOGLE_PRESET_ICON_KEY)) {
    if (hostname.includes(preset.replace("google-", "").replace("contacts", "people"))) return key;
  }
  for (const key of KNOWN_LOGO_KEYS) {
    const matches =
      key === "gmail"
        ? hostname.includes("gmail") || hostname === "mail.google.com"
        : hostname.includes(key);
    if (matches) return key;
  }
  if (hostname.endsWith("googleapis.com")) return "google";
  return null;
}

/**
 * Image for a custom server the catalog has no brand glyph for: the icon the
 * MCP server declared in its initialize result, otherwise its origin favicon.
 * Returns undefined for non-http(s) URLs so callers fall back to a letter tile.
 */
export function connectorImageUrl(url: string, logoUrl?: string | null): string | undefined {
  const declared = logoUrl?.trim();
  if (declared !== undefined && /^https?:\/\//i.test(declared)) return declared;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}/favicon.ico`;
    }
  } catch {
    // The connector URL is validated upstream; a malformed value gets a tile.
  }
  return undefined;
}

const KNOWN_LOGO_KEYS: ReadonlySet<string> = new Set([
  "atlassian",
  "clickhouse",
  "cloudflare",
  "context7",
  "github",
  "gmail",
  "linear",
  "neon",
  "notion",
  "render",
  "sentry",
  "slack",
  "stripe",
  "supabase",
  "vercel",
]);

/**
 * Services users most often want their agents to reach through the gateway.
 * Setup happens in the gateway's own console (its account authorization);
 * DAK only deep-links there, because credentials never enter DAK.
 */
export interface PopularService {
  readonly serviceId: string;
  readonly name: string;
}

export const POPULAR_MCP_SERVICES: ReadonlyArray<PopularService> = [
  { serviceId: "github", name: "GitHub" },
  { serviceId: "slack", name: "Slack" },
  { serviceId: "gmail", name: "Gmail" },
  { serviceId: "notion", name: "Notion" },
  { serviceId: "linear", name: "Linear" },
  { serviceId: "supabase", name: "Supabase" },
  { serviceId: "stripe", name: "Stripe" },
  { serviceId: "sentry", name: "Sentry" },
  { serviceId: "cloudflare", name: "Cloudflare" },
  { serviceId: "vercel", name: "Vercel" },
];

/** Console root for a gateway endpoint URL, or null when it cannot be parsed. */
export function gatewayConsoleUrl(endpointUrl: string): string | null {
  try {
    return `${new URL(endpointUrl).origin}/`;
  } catch {
    return null;
  }
}

export interface AccountMcpApplyPlan {
  /** Saved presets this environment can connect right now. */
  readonly toConnect: ReadonlyArray<McpConnectorPreset>;
  /** Saved presets that still need vendor sign-in before they can connect. */
  readonly awaitingSignIn: ReadonlyArray<McpConnectorPreset>;
  /** Saved presets already connected here. */
  readonly alreadyConnected: number;
}

/**
 * What applying an account's saved MCP set would do on this environment:
 * connect the ones that work today, keep the OAuth-gated ones waiting, and
 * never duplicate a server that is already here.
 */
export function planAccountMcpApply(
  savedPresetIds: ReadonlyArray<string>,
  presets: ReadonlyArray<McpConnectorPreset>,
  connectors: ReadonlyArray<McpConnector>,
): AccountMcpApplyPlan {
  const saved = new Set(savedPresetIds);
  const connectedPresetIds = new Set(connectors.flatMap((c) => (c.presetId ? [c.presetId] : [])));
  const connectedUrls = new Set(connectors.map((c) => comparableUrl(c.url)));
  const toConnect: Array<McpConnectorPreset> = [];
  const awaitingSignIn: Array<McpConnectorPreset> = [];
  let alreadyConnected = 0;
  for (const preset of presets) {
    if (!saved.has(preset.presetId)) continue;
    if (connectedPresetIds.has(preset.presetId) || connectedUrls.has(comparableUrl(preset.url))) {
      alreadyConnected += 1;
    } else {
      // OAuth presets connect through the same browser sign-in flow.
      toConnect.push(preset);
    }
  }
  return { toConnect, awaitingSignIn, alreadyConnected };
}

export const CONNECTOR_POLL_INTERVAL_MS = 2_000;
