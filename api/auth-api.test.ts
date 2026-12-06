import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { allowedAccountMcpOrigin, GET as accountMcpHandler } from "./account-mcp.js";
import { validateAccountMcpPresetIds, validateOpenConnectorSetup } from "./_lib/accountMcp.js";
import { CREATE_USERS_TABLE } from "./_lib/db.js";
import { clerkUserToRow } from "./_lib/users.js";
import { GET as meHandler } from "./me.js";
import { POST as clerkWebhookHandler } from "./webhooks/clerk.js";

const ENV_KEYS = ["CLERK_SECRET_KEY", "CLERK_WEBHOOK_SIGNING_SECRET", "DATABASE_URL"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("clerkUserToRow", () => {
  it("prefers the primary email address", () => {
    const row = clerkUserToRow({
      id: "user_1",
      first_name: "Ada",
      last_name: "Lovelace",
      image_url: "https://img.example/ada.png",
      primary_email_address_id: "em_2",
      email_addresses: [
        { id: "em_1", email_address: "first@x.dev" },
        { id: "em_2", email_address: "primary@x.dev" },
      ],
    });
    expect(row).toEqual({
      clerkId: "user_1",
      email: "primary@x.dev",
      firstName: "Ada",
      lastName: "Lovelace",
      imageUrl: "https://img.example/ada.png",
    });
  });

  it("falls back to the first address and empty strings", () => {
    expect(
      clerkUserToRow({
        id: "user_2",
        email_addresses: [{ id: "em_1", email_address: "only@x.dev" }],
      }),
    ).toEqual({
      clerkId: "user_2",
      email: "only@x.dev",
      firstName: "",
      lastName: "",
      imageUrl: "",
    });
  });
});

describe("users table", () => {
  it("is keyed by the Clerk user id", () => {
    expect(CREATE_USERS_TABLE).toContain("clerk_id TEXT PRIMARY KEY");
    expect(CREATE_USERS_TABLE).toContain("CREATE TABLE IF NOT EXISTS users");
  });
});

describe("GET /api/me", () => {
  it("rejects requests without a bearer token", async () => {
    process.env.CLERK_SECRET_KEY = "sk_test_dummy";
    const response = await meHandler(new Request("https://dak.example/api/me"));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
  });

  it("rejects non-GET methods", async () => {
    const response = await meHandler(new Request("https://dak.example/api/me", { method: "POST" }));
    expect(response.status).toBe(405);
  });
});

describe("account MCP presets", () => {
  it("accepts catalog ids and dedupes them", () => {
    expect(validateAccountMcpPresetIds(["github", "context7", "github"])).toEqual([
      "github",
      "context7",
    ]);
    expect(validateAccountMcpPresetIds([])).toEqual([]);
  });

  it("rejects off-catalog and non-array input", () => {
    expect(validateAccountMcpPresetIds(["not-a-preset"])).toBeNull();
    expect(validateAccountMcpPresetIds("github")).toBeNull();
    expect(validateAccountMcpPresetIds([42])).toBeNull();
  });

  it("validates OpenConnector setups without storing credentials", () => {
    expect(
      validateOpenConnectorSetup({ endpointUrl: "https://oc.example.com/mcp", hasToken: true }),
    ).toEqual({ endpointUrl: "https://oc.example.com/mcp", hasToken: true });
    expect(
      validateOpenConnectorSetup({ endpointUrl: "http://localhost:3000/mcp#frag", hasToken: 1 }),
    ).toEqual({ endpointUrl: "http://localhost:3000/mcp", hasToken: false });
    expect(
      validateOpenConnectorSetup({ endpointUrl: "https://u:p@oc.example.com/mcp" }),
    ).toBeNull();
    expect(validateOpenConnectorSetup({ endpointUrl: "http://oc.example.com/mcp" })).toBeNull();
    expect(validateOpenConnectorSetup("https://oc.example.com/mcp")).toBeNull();
  });

  it("only grants CORS to the app origins", () => {
    expect(allowedAccountMcpOrigin("null")).toBe("null");
    expect(allowedAccountMcpOrigin("https://dak-code.vercel.app")).toBe(
      "https://dak-code.vercel.app",
    );
    expect(allowedAccountMcpOrigin("http://localhost:4173")).toBe("http://localhost:4173");
    expect(allowedAccountMcpOrigin("https://evil.example")).toBeNull();
    expect(allowedAccountMcpOrigin(null)).toBeNull();
  });

  it("requires a signed-in user", async () => {
    process.env.CLERK_SECRET_KEY = "sk_test_dummy";
    process.env.DATABASE_URL = "postgresql://user:pass@host.invalid/db";
    const response = await accountMcpHandler(new Request("https://dak.example/api/account-mcp"));
    expect(response.status).toBe(401);
  });

  it("answers CORS preflight for the desktop origin", async () => {
    const response = await accountMcpHandler(
      new Request("https://dak.example/api/account-mcp", {
        method: "OPTIONS",
        headers: { Origin: "null" },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("null");
  });
});

describe("POST /api/webhooks/clerk", () => {
  it("fails closed when the signing secret is not configured", async () => {
    const response = await clerkWebhookHandler(
      new Request("https://dak.example/api/webhooks/clerk", {
        method: "POST",
        body: "{}",
      }),
    );
    expect(response.status).toBe(500);
  });

  it("rejects invalid signatures before touching the database", async () => {
    process.env.CLERK_WEBHOOK_SIGNING_SECRET = "whsec_test_dummy";
    const response = await clerkWebhookHandler(
      new Request("https://dak.example/api/webhooks/clerk", {
        method: "POST",
        headers: {
          "svix-id": "msg_1",
          "svix-timestamp": "1710000000",
          "svix-signature": "v1,invalid",
        },
        body: JSON.stringify({ type: "user.created", data: { id: "user_1" } }),
      }),
    );
    expect(response.status).toBe(400);
  });
});
