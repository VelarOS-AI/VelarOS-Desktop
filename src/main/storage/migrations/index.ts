import type { StorageMigration } from './MigrationTypes'
import { InitialStorageMigration } from './Migration001Initial'
import { DevEnvironmentStorageMigration } from './Migration002DevEnvironment'
import { MemoryEmbeddingAndSearchStorageMigration } from './Migration003MemoryEmbeddingAndSearch'
import { MemoryTextSearchStorageMigration } from './Migration004MemoryTextSearch'
import { DropLegacyMemoryChunkFtsStorageMigration } from './Migration005DropLegacyMemoryChunkFts'
import { KnowledgeDocumentsStorageMigration } from './Migration006KnowledgeDocuments'
import { KnowledgeFileIndexStorageMigration } from './Migration007KnowledgeFileIndex'
import { SelfIterationLedgerStorageMigration } from './Migration008SelfIterationLedger'

/** 按版本顺序排列的全部 SQLite 迁移；新增迁移必须追加到数组末尾。 */
export const StorageMigrations: StorageMigration[] = [
  InitialStorageMigration,
  DevEnvironmentStorageMigration,
  MemoryEmbeddingAndSearchStorageMigration,
  MemoryTextSearchStorageMigration,
  DropLegacyMemoryChunkFtsStorageMigration,
  KnowledgeDocumentsStorageMigration,
  KnowledgeFileIndexStorageMigration,
  SelfIterationLedgerStorageMigration,
]
