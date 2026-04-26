import type { StorageMigration } from './MigrationTypes'

export const MemoryTextSearchStorageMigration: StorageMigration = {
  version: 4,
  name: 'memory_text_search',
  upSql: `
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_search_fts USING fts5(
      memory_id UNINDEXED,
      title,
      summary,
      content,
      tags,
      tokenize = 'unicode61'
    );

    DELETE FROM memory_search_fts;

    INSERT INTO memory_search_fts (memory_id, title, summary, content, tags)
    SELECT
      memories.id,
      memories.title,
      memories.summary,
      memories.content,
      COALESCE((
        SELECT group_concat(value, ' ')
        FROM json_each(memories.tags_json)
      ), '')
    FROM memories;
  `,
}
