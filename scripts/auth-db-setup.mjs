// Creates the `users` table backing the website account sync (/api/me and
// the Clerk webhook). Idempotent: safe to re-run. The API functions also
// create the table on first write, so this is only needed to verify the
// DATABASE_URL and schema up front.
//
// Usage: DATABASE_URL=postgresql://... vp run auth:db:setup
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString,
  max: 1,
  ssl: connectionString.includes("sslmode=disable") ? false : { rejectUnauthorized: true },
});

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      clerk_id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  console.log("users table is ready");
} finally {
  await pool.end();
}
