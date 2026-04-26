import { StorageSchema } from '../core/Schema'
import type { StorageMigration } from './MigrationTypes'

export const InitialStorageMigration: StorageMigration = {
  version: 1,
  name: 'initial_storage',
  upSql: StorageSchema,
}
