import type { ConfigMigration } from './MigrationTypes'

/** Preserve the persisted schema cursor after retiring the former version-five migration. */
export const ReservedConfigMigrationV5: ConfigMigration = {
  version: 5,
  name: 'reserved_v5',
  migrate: (store) => store,
}
