import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Phased approval and deviation-scoped scope allowance for thread plans.
 * `approved_phase` is null until a plan is approved through a specific phase;
 * null reads as fully approved, matching plans frozen before phases existed.
 * `allowed_files_json` snapshots the out-of-scope files an approved deviation
 * permits for its step at approval time.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE thread_plans ADD COLUMN approved_phase INTEGER
  `;

  yield* sql`
    ALTER TABLE thread_plan_deviations ADD COLUMN allowed_files_json TEXT
  `;
});
