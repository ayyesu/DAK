import pg from "pg";

/**
 * Shared Postgres pool for the Vercel functions under /api.
 * One pool per function instance; `max: 1` keeps serverless instances from
 * opening a connection fan-out against Neon.
 */
let pool: pg.Pool | null = null;
let tableReady: Promise<void> | null = null;
let accountMcpTableReady: Promise<void> | null = null;
let accountOpenConnectorTableReady: Promise<void> | null = null;

export const CREATE_USERS_TABLE = `
  CREATE TABLE IF NOT EXISTS users (
    clerk_id TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

export function getPool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured");
  }
  pool ??= new pg.Pool({
    connectionString,
    max: 1,
    // Neon connection strings carry sslmode=require. Passing an ssl object
    // makes pg honor it with certificate verification on every driver version.
    ssl: connectionString.includes("sslmode=disable") ? false : { rejectUnauthorized: true },
  });
  return pool;
}

export const CREATE_ACCOUNT_MCP_PRESETS_TABLE = `
  CREATE TABLE IF NOT EXISTS account_mcp_presets (
    clerk_id TEXT NOT NULL,
    preset_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (clerk_id, preset_id)
  )
`;

export const CREATE_ACCOUNT_OPEN_CONNECTOR_TABLE = `
  CREATE TABLE IF NOT EXISTS account_open_connector (
    clerk_id TEXT PRIMARY KEY,
    endpoint_url TEXT NOT NULL,
    has_token BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

/** Idempotent schema setup, cached per instance after the first call. */
export function ensureUsersTable(): Promise<void> {
  const ready = (tableReady ??= getPool()
    .query(CREATE_USERS_TABLE)
    .then(() => undefined)
    .catch((error: unknown) => {
      tableReady = null;
      throw error;
    }));
  return ready;
}

/** Idempotent schema setup for account-saved MCP presets. */
export function ensureAccountMcpPresetsTable(): Promise<void> {
  const ready = (accountMcpTableReady ??= getPool()
    .query(CREATE_ACCOUNT_MCP_PRESETS_TABLE)
    .then(() => undefined)
    .catch((error: unknown) => {
      accountMcpTableReady = null;
      throw error;
    }));
  return ready;
}

/** Idempotent schema setup for account-saved OpenConnector setups. */
export function ensureAccountOpenConnectorTable(): Promise<void> {
  const ready = (accountOpenConnectorTableReady ??= getPool()
    .query(CREATE_ACCOUNT_OPEN_CONNECTOR_TABLE)
    .then(() => undefined)
    .catch((error: unknown) => {
      accountOpenConnectorTableReady = null;
      throw error;
    }));
  return ready;
}
