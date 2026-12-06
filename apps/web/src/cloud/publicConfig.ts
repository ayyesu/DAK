import { relayClerkTokenOptions } from "@dak/shared/relayAuth";
import { normalizeSecureRelayUrl } from "@dak/shared/relayUrl";
import * as Schema from "effect/Schema";

export class CloudPublicConfigMissingError extends Schema.TaggedError<CloudPublicConfigMissingError>()(
  "CloudPublicConfigMissingError",
  {
    key: Schema.Literal("DAK_CLERK_JWT_TEMPLATE"),
  },
) {
  override get message(): string {
    return `${this.key} is not configured.`;
  }
}

export interface CloudPublicConfig {
  readonly clerkPublishableKey: string | null;
  readonly clerkJwtTemplate: string | null;
  readonly relayUrl: string | null;
  /**
   * Base URL of the hosted account API (saved MCP presets). Set only by
   * deployments that run one, e.g. https://dak-code.vercel.app. Local dev may
   * use an http loopback URL.
   */
  readonly accountApiUrl: string | null;
  /**
   * MCP endpoint of an operator-hosted services gateway. When set, Settings
   * offers one-click OAuth connection to it instead of asking the user to
   * run and key a gateway themselves.
   */
  readonly hostedGatewayUrl: string | null;
  readonly relayTracing: {
    readonly tracesUrl: string | null;
    readonly tracesDataset: string | null;
    readonly tracesToken: string | null;
  };
}

export function trimNonEmpty(value: string | undefined): string | null {
  return value?.trim() || null;
}

function normalizeSecureUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizeHttpsOrLoopbackUrl(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(isLoopback && url.protocol === "http:")) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function resolveCloudPublicConfig(): CloudPublicConfig {
  return {
    clerkPublishableKey: trimNonEmpty(
      import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined,
    ),
    clerkJwtTemplate: trimNonEmpty(import.meta.env.VITE_CLERK_JWT_TEMPLATE as string | undefined),
    relayUrl: normalizeSecureRelayUrl(
      (import.meta.env.VITE_DAK_RELAY_URL as string | undefined) ?? "",
    ),
    accountApiUrl: normalizeHttpsOrLoopbackUrl(
      import.meta.env.VITE_DAK_ACCOUNT_API_URL as string | undefined,
    ),
    hostedGatewayUrl: normalizeHttpsOrLoopbackUrl(
      import.meta.env.VITE_DAK_HOSTED_GATEWAY_URL as string | undefined,
    ),
    relayTracing: {
      tracesUrl: normalizeSecureUrl(
        (import.meta.env.VITE_RELAY_OTLP_TRACES_URL as string | undefined) ?? "",
      ),
      tracesDataset: trimNonEmpty(
        import.meta.env.VITE_RELAY_OTLP_TRACES_DATASET as string | undefined,
      ),
      tracesToken: trimNonEmpty(import.meta.env.VITE_RELAY_OTLP_TRACES_TOKEN as string | undefined),
    },
  };
}

export function resolveRelayTracingConfig() {
  const { relayTracing } = resolveCloudPublicConfig();
  return relayTracing.tracesUrl && relayTracing.tracesDataset && relayTracing.tracesToken
    ? {
        tracesUrl: relayTracing.tracesUrl,
        tracesDataset: relayTracing.tracesDataset,
        tracesToken: relayTracing.tracesToken,
      }
    : null;
}

export function hasCloudPublicConfig(): boolean {
  const config = resolveCloudPublicConfig();
  return Boolean(config.clerkPublishableKey && config.clerkJwtTemplate && config.relayUrl);
}

/**
 * Identity-only sign-in needs just the publishable key. Builds configured
 * with a key but no JWT template/relay (self-hosted or fork deployments)
 * still offer the optional account; relay-backed DAK Connect features stay
 * gated on the full cloud config above.
 */
export function hasClerkIdentityConfig(): boolean {
  return Boolean(resolveCloudPublicConfig().clerkPublishableKey);
}

/** Hosted account API base URL, when this deployment configures one. */
export function resolveAccountApiUrl(): string | null {
  return resolveCloudPublicConfig().accountApiUrl;
}

/** Hosted services-gateway MCP endpoint, when this deployment configures one. */
export function resolveHostedGatewayUrl(): string | null {
  return resolveCloudPublicConfig().hostedGatewayUrl;
}

export function resolveRelayClerkTokenOptions() {
  const { clerkJwtTemplate } = resolveCloudPublicConfig();
  if (!clerkJwtTemplate) {
    throw new CloudPublicConfigMissingError({ key: "DAK_CLERK_JWT_TEMPLATE" });
  }
  return relayClerkTokenOptions(clerkJwtTemplate);
}
