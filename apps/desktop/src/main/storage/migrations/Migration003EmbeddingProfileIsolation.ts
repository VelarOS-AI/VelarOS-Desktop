import { KnowledgeEmbeddingProfileIsolationMigration } from '@velaros-ai/memory/knowledge'

import type { StorageMigration } from './MigrationTypes'

/** 向量按 embedding profile 与内容版本并存，模型切换不再改写旧索引。 */
export const EmbeddingProfileIsolationMigration: StorageMigration = {
  ...KnowledgeEmbeddingProfileIsolationMigration,
}
