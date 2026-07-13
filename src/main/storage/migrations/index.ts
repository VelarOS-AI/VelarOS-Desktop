import { InitialStorageMigration } from './Migration001Initial'
import { MemoryScopeMigration } from './Migration002MemoryScope'
import { BackgroundTaskSessionOwnershipMigration } from './Migration003BackgroundTaskSessionOwnership'
import { BackgroundTaskProcessIdentityMigration } from './Migration004BackgroundTaskProcessIdentity'
import { ScheduledTasksMigration } from './Migration005ScheduledTasks'
import { ScheduledTaskExecutionMetadataMigration } from './Migration006ScheduledTaskExecutionMetadata'
import { ScheduledTaskModesMigration } from './Migration007ScheduledTaskModes'
import { ScheduledTaskAttachmentsMigration } from './Migration008ScheduledTaskAttachments'
import { MemoryTreeFoundationMigration } from './Migration009MemoryTreeFoundation'
import type { StorageMigration } from './MigrationTypes'

/**
 * 按版本顺序排列的全部 SQLite 迁移；新增迁移必须追加到数组末尾。
 *
 * 关键约束：
 *  - 数组顺序即执行顺序，MigrationManager 不会重排。
 *  - version 编号必须单调递增并永远不复用——已经发布过的迁移即使有缺陷，也只能用
 *    新版本号写补丁迁移，而不是修改旧文件。schema_migrations 表只按 version 判断是否已应用。
 *  - upSql 必须幂等友好：所有 CREATE 语句使用 IF NOT EXISTS，便于人为修复后重跑。
 */
export const StorageMigrations: StorageMigration[] = [
  InitialStorageMigration,
  MemoryScopeMigration,
  BackgroundTaskSessionOwnershipMigration,
  BackgroundTaskProcessIdentityMigration,
  ScheduledTasksMigration,
  ScheduledTaskExecutionMetadataMigration,
  ScheduledTaskModesMigration,
  ScheduledTaskAttachmentsMigration,
  MemoryTreeFoundationMigration,
]
