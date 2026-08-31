import { KnowledgeEmbeddingProfileIsolationMigration } from '@velaros-ai/memory/knowledge'

import type { StorageMigration } from './MigrationTypes'

/** 保留 Platform Memory 已发布的 v3 迁移身份与执行内容。 */
export const EmbeddingProfileIsolationMigration: StorageMigration = {
  ...KnowledgeEmbeddingProfileIsolationMigration,
}
