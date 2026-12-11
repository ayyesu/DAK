import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Thread plans own their tables instead of reusing thread projections: a plan
 * is curated by the user, outlives single turns, and keeps frozen versions the
 * conversation never shows. Nothing here duplicates message history.
 *
 * The draft and each version are stored as one JSON document. A plan is small
 * (the context budget caps it) and always read and written whole, so rows per
 * decision would only add joins.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_plans (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      status TEXT NOT NULL,
      rev INTEGER NOT NULL,
      version INTEGER NOT NULL,
      version_hash TEXT,
      content_json TEXT NOT NULL,
      -- Execution progress by step id. Kept apart from content so a frozen
      -- version never changes while its steps run.
      step_states_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      approved_at TEXT
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_plan_versions (
      thread_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      version_hash TEXT NOT NULL,
      content_json TEXT NOT NULL,
      approved_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, version)
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_plan_proposals (
      proposal_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      change_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    )
  `;

  // Pending proposals are read on every snapshot; dismissed ones are read to
  // keep the agent from proposing them again.
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_thread_plan_proposals_thread
    ON thread_plan_proposals(thread_id, status, created_at)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_plan_deviations (
      deviation_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      step_id TEXT,
      version INTEGER NOT NULL,
      summary TEXT NOT NULL,
      proposed_change TEXT NOT NULL,
      affects_json TEXT NOT NULL,
      status TEXT NOT NULL,
      resolution_note TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_thread_plan_deviations_thread
    ON thread_plan_deviations(thread_id, status, created_at)
  `;
});
