import type { StorageMigration } from './MigrationTypes'
import { InitialStorageMigration } from './Migration001Initial'

/** 按版本顺序排列的全部 SQLite 迁移；新增迁移必须追加到数组末尾。 */
export const StorageMigrations: StorageMigration[] = [InitialStorageMigration]
