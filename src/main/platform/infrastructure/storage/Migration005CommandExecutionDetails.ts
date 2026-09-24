import type { SqliteMigration } from '@velaros-ai/core/utils/SqliteMigrations'

/** Preserve execution/capture facts without changing historical command rows. */
export const CommandExecutionDetailsMigration: SqliteMigration = {
  version: 5,
  name: 'command_execution_details',
  upSql: `
    CREATE TABLE IF NOT EXISTS command_execution_details (
      run_id TEXT PRIMARY KEY,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (run_id) REFERENCES command_runs(id) ON DELETE CASCADE
    );
  `,
}
