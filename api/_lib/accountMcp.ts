import { ensureAccountMcpPresetsTable, ensureAccountOpenConnectorTable, getPool } from "./db.js";

export interface AccountMcpPresetInfo {
  readonly presetId: string;
  readonly name: string;
  readonly url: string;
  readonly auth: "none" | "oauth";
}

/**
 * Mirror of the connector catalog in packages/shared/src/mcpConnectors.ts.
 * Keep the two in sync: this copy exists because the Vercel functions cannot
 * import the workspace package. `auth: "none"` presets connect today; the
 * OAuth ones are remembered on the account until connector sign-in lands.
 */
export const ACCOUNT_MCP_CATALOG: ReadonlyArray<AccountMcpPresetInfo> = [
  { presetId: "context7", name: "Context7", url: "https://mcp.context7.com/mcp", auth: "none" },
  { presetId: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", auth: "oauth" },
  { presetId: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", auth: "oauth" },
  {
    presetId: "clickhouse",
    name: "ClickHouse",
    url: "https://mcp.clickhouse.cloud/mcp",
    auth: "oauth",
  },
  { presetId: "stripe", name: "Stripe", url: "https://mcp.stripe.com", auth: "oauth" },
  {
    presetId: "cloudflare",
    name: "Cloudflare",
    url: "https://mcp.cloudflare.com/mcp",
    auth: "oauth",
  },
  { presetId: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", auth: "oauth" },
  {
    presetId: "github",
    name: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    auth: "oauth",
  },
  { presetId: "vercel", name: "Vercel", url: "https://mcp.vercel.com", auth: "oauth" },
  {
    presetId: "atlassian",
    name: "Atlassian",
    url: "https://mcp.atlassian.com/v1/mcp",
    auth: "oauth",
  },
  { presetId: "neon", name: "Neon", url: "https://mcp.neon.tech/mcp", auth: "oauth" },
];

const CATALOG_IDS = new Set(ACCOUNT_MCP_CATALOG.map((preset) => preset.presetId));

/** Deduped catalog ids from untrusted input, or null when anything is off-catalog. */
export function validateAccountMcpPresetIds(input: unknown): ReadonlyArray<string> | null {
  if (!Array.isArray(input)) return null;
  const ids: Array<string> = [];
  for (const value of input) {
    if (typeof value !== "string" || !CATALOG_IDS.has(value)) return null;
    if (!ids.includes(value)) ids.push(value);
  }
  return ids;
}

export function describeAccountMcpPresets(
  presetIds: ReadonlyArray<string>,
): ReadonlyArray<AccountMcpPresetInfo & { readonly available: boolean }> {
  const byId = new Map(ACCOUNT_MCP_CATALOG.map((preset) => [preset.presetId, preset]));
  return presetIds.flatMap((presetId) => {
    const preset = byId.get(presetId);
    return preset === undefined ? [] : [{ ...preset, available: preset.auth === "none" }];
  });
}

export async function getAccountMcpPresetIds(clerkId: string): Promise<ReadonlyArray<string>> {
  await ensureAccountMcpPresetsTable();
  const result = await getPool().query<{ preset_id: string }>(
    "SELECT preset_id FROM account_mcp_presets WHERE clerk_id = $1 ORDER BY created_at, preset_id",
    [clerkId],
  );
  return result.rows.map((row) => row.preset_id);
}

export interface AccountOpenConnectorSetup {
  readonly endpointUrl: string;
  /** Whether the saving device held a runtime token. The token itself is never synced. */
  readonly hasToken: boolean;
}

/**
 * Validates an account-synced OpenConnector setup: an https MCP endpoint (or
 * loopback http for a local runtime), no embedded credentials, no query or
 * fragment. Returns the normalized setup, or null when invalid.
 */
export function validateOpenConnectorSetup(input: unknown): AccountOpenConnectorSetup | null {
  if (typeof input !== "object" || input === null) return null;
  const { endpointUrl, hasToken } = input as Record<string, unknown>;
  if (typeof endpointUrl !== "string" || endpointUrl.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl);
  } catch {
    return null;
  }
  const isLoopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(isLoopback && parsed.protocol === "http:")) return null;
  if (parsed.username.length > 0 || parsed.password.length > 0) return null;
  parsed.hash = "";
  parsed.search = "";
  return { endpointUrl: parsed.toString(), hasToken: hasToken === true };
}

export async function getAccountOpenConnectorSetup(
  clerkId: string,
): Promise<AccountOpenConnectorSetup | null> {
  await ensureAccountOpenConnectorTable();
  const result = await getPool().query<{ endpoint_url: string; has_token: boolean }>(
    "SELECT endpoint_url, has_token FROM account_open_connector WHERE clerk_id = $1",
    [clerkId],
  );
  const row = result.rows[0];
  return row === undefined ? null : { endpointUrl: row.endpoint_url, hasToken: row.has_token };
}

export async function setAccountOpenConnectorSetup(
  clerkId: string,
  setup: AccountOpenConnectorSetup | null,
): Promise<void> {
  await ensureAccountOpenConnectorTable();
  if (setup === null) {
    await getPool().query("DELETE FROM account_open_connector WHERE clerk_id = $1", [clerkId]);
    return;
  }
  await getPool().query(
    `INSERT INTO account_open_connector (clerk_id, endpoint_url, has_token)
     VALUES ($1, $2, $3)
     ON CONFLICT (clerk_id) DO UPDATE SET
       endpoint_url = EXCLUDED.endpoint_url,
       has_token = EXCLUDED.has_token,
       updated_at = now()`,
    [clerkId, setup.endpointUrl, setup.hasToken],
  );
}

export async function setAccountMcpPresetIds(
  clerkId: string,
  presetIds: ReadonlyArray<string>,
): Promise<void> {
  await ensureAccountMcpPresetsTable();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM account_mcp_presets WHERE clerk_id = $1", [clerkId]);
    for (const presetId of presetIds) {
      await client.query(
        "INSERT INTO account_mcp_presets (clerk_id, preset_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [clerkId, presetId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
