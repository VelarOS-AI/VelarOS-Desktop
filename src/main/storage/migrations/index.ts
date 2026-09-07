import { FlaggedTasksMigration } from '@mods/flagged-tasks/main/storage/Migration002FlaggedTasks'

import { InitialStorageMigration } from './Migration001Initial'
import { EmbeddingProfileIsolationMigration } from './Migration003EmbeddingProfileIsolation'
import { StableSchemaCompatibilityMigration } from './Migration004StableSchemaCompatibility'
import { CommandExecutionDetailsMigration } from './Migration005CommandExecutionDetails'
import type { StorageMigration } from './MigrationTypes'

/**
 * 测试版发布前的开发期迁移已压缩为 v1 基线。
 * 此后新增迁移必须追加到数组末尾，不得修改已发布版本。
 *
 * 关键约束：
 *  - 数组顺序即执行顺序，MigrationManager 不会重排。
 *  - version 编号必须单调递增并永远不复用——已经发布过的迁移即使有缺陷，也只能用
 *    新版本号写补丁迁移，而不是修改旧文件。schema_migrations 表只按 version 判断是否已应用。
 *  - upSql 必须幂等友好：所有 CREATE 语句使用 IF NOT EXISTS，便于人为修复后重跑；仅在
 *    必须检查旧列形状时使用程序化 up。
 */
export const StorageMigrations: StorageMigration[] = [
  InitialStorageMigration,
  FlaggedTasksMigration,
  EmbeddingProfileIsolationMigration,
  StableSchemaCompatibilityMigration,
  CommandExecutionDetailsMigration,
]
