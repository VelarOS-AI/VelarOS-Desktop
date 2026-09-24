import { InitialStorageMigration } from './Migration001Initial'
import { CommandExecutionDetailsMigration } from './Migration005CommandExecutionDetails'
import type { SqliteMigration } from '@velaros-ai/core/utils/SqliteMigrations'

/** 当前宿主的命令与记忆存储。迁移按原版本顺序执行，后续版本号继续递增。 */
export const StorageMigrations: readonly SqliteMigration[] = [
  InitialStorageMigration,
  CommandExecutionDetailsMigration,
]
