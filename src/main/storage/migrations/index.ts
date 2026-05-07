import type { StorageMigration } from './MigrationTypes'
import { InitialStorageMigration } from './Migration001Initial'
import { DevEnvironmentStorageMigration } from './Migration002DevEnvironment'
import { MemoryEmbeddingAndSearchStorageMigration } from './Migration003MemoryEmbeddingAndSearch'
import { MemoryTextSearchStorageMigration } from './Migration004MemoryTextSearch'
import { KnowledgeDocumentsStorageMigration } from './Migration006KnowledgeDocuments'
import { KnowledgeFileIndexStorageMigration } from './Migration007KnowledgeFileIndex'
import { SelfIterationLedgerStorageMigration } from './Migration008SelfIterationLedger'

export const StorageMigrations: StorageMigration[] = [
  InitialStorageMigration,
  DevEnvironmentStorageMigration,
  MemoryEmbeddingAndSearchStorageMigration,
  MemoryTextSearchStorageMigration,
  KnowledgeDocumentsStorageMigration,
  KnowledgeFileIndexStorageMigration,
  SelfIterationLedgerStorageMigration,
]
