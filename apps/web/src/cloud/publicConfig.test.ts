import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CloudPublicConfigMissingError,
  hasClerkIdentityConfig,
  hasCloudPublicConfig,
  resolveAccountApiUrl,
  resolveHostedGatewayUrl,
  resolveRelayClerkTokenOptions,
} from "./publicConfig.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("hasCloudPublicConfig", () => {
  it("requires both public cloud values", () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "");
    vi.stubEnv("VITE_DAK_RELAY_URL", "");
    expect(hasCloudPublicConfig()).toBe(false);

    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    expect(hasCloudPublicConfig()).toBe(false);

    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "dak-relay");
    expect(hasCloudPublicConfig()).toBe(false);

    vi.stubEnv("VITE_DAK_RELAY_URL", "https://relay.example.test");
    expect(hasCloudPublicConfig()).toBe(true);
  });

  it("rejects an insecure relay URL", () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "dak-relay");
    vi.stubEnv("VITE_DAK_RELAY_URL", "http://relay.example.test");

    expect(hasCloudPublicConfig()).toBe(false);
  });

  it("enables identity-only sign-in with just the publishable key", () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "");
    vi.stubEnv("VITE_DAK_RELAY_URL", "");
    expect(hasClerkIdentityConfig()).toBe(false);

    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    expect(hasClerkIdentityConfig()).toBe(true);
    // Identity alone must not turn on relay-backed Connect features.
    expect(hasCloudPublicConfig()).toBe(false);
  });

  it("accepts https and loopback account API URLs only", () => {
    vi.stubEnv("VITE_DAK_ACCOUNT_API_URL", "https://dak-code.vercel.app/");
    expect(resolveAccountApiUrl()).toBe("https://dak-code.vercel.app");

    vi.stubEnv("VITE_DAK_ACCOUNT_API_URL", "http://localhost:3000");
    expect(resolveAccountApiUrl()).toBe("http://localhost:3000");

    vi.stubEnv("VITE_DAK_ACCOUNT_API_URL", "http://dak-code.vercel.app");
    expect(resolveAccountApiUrl()).toBeNull();

    vi.stubEnv("VITE_DAK_ACCOUNT_API_URL", "");
    expect(resolveAccountApiUrl()).toBeNull();
  });

  it("accepts https and loopback hosted gateway URLs only", () => {
    vi.stubEnv("VITE_DAK_HOSTED_GATEWAY_URL", "https://gateway.example.test/mcp");
    expect(resolveHostedGatewayUrl()).toBe("https://gateway.example.test/mcp");

    vi.stubEnv("VITE_DAK_HOSTED_GATEWAY_URL", "http://localhost:3000/mcp");
    expect(resolveHostedGatewayUrl()).toBe("http://localhost:3000/mcp");

    vi.stubEnv("VITE_DAK_HOSTED_GATEWAY_URL", "http://gateway.example.test/mcp");
    expect(resolveHostedGatewayUrl()).toBeNull();

    vi.stubEnv("VITE_DAK_HOSTED_GATEWAY_URL", "");
    expect(resolveHostedGatewayUrl()).toBeNull();
  });

  it("reports the missing Clerk JWT template as structured configuration", () => {
    vi.stubEnv("VITE_CLERK_JWT_TEMPLATE", "");

    expect(() => resolveRelayClerkTokenOptions()).toThrowError(
      new CloudPublicConfigMissingError({ key: "DAK_CLERK_JWT_TEMPLATE" }),
    );
  });
});
