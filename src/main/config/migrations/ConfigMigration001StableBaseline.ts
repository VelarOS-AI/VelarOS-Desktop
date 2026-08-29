import type { ConfigMigration } from './MigrationTypes'

/** 正式版 settings.json 基线；后续结构演进从 v2 起追加。 */
export const StableConfigBaselineMigration: ConfigMigration = {
  version: 1,
  name: 'stable_config_baseline',
  migrate: (store) => store,
}
