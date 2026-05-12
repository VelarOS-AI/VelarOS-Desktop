import type { StorageMigration } from './MigrationTypes'

/**
 * 记忆 kind 企业级归一化：去掉与「工作区知识库」混淆的 `knowledge` 记忆类型。
 *
 * - 有 workspaceRoot 的旧 knowledge 行 → `project`
 * - 其余 knowledge 行 → `user`
 * - 在 metadata 写入 memoryClassification，便于审计与排障
 */
export const MemoryKindScopeNormalizationMigration: StorageMigration = {
  version: 2,
  name: 'memory_kind_scope_normalization',
  upSql: `
    UPDATE memories
    SET
      kind = 'project',
      metadata_json = json_patch(
        CASE
          WHEN json_valid(metadata_json) = 1 AND json_type(metadata_json) = 'object' THEN metadata_json
          ELSE '{}'
        END,
        json_object(
          'memoryClassification',
          json_object(
            'schemaVersion', 2,
            'priorKind', 'knowledge',
            'normalizedReason', 'has_workspace',
            'normalizedAt', (cast(strftime('%s', 'now') as integer) * 1000)
          )
        )
      ),
      updated_at = (cast(strftime('%s', 'now') as integer) * 1000),
      index_status = 'pending',
      index_error = ''
    WHERE kind = 'knowledge'
      AND trim(coalesce(json_extract(metadata_json, '$.workspaceRoot'), '')) != '';

    UPDATE memories
    SET
      kind = 'user',
      metadata_json = json_patch(
        CASE
          WHEN json_valid(metadata_json) = 1 AND json_type(metadata_json) = 'object' THEN metadata_json
          ELSE '{}'
        END,
        json_object(
          'memoryClassification',
          json_object(
            'schemaVersion', 2,
            'priorKind', 'knowledge',
            'normalizedReason', 'no_workspace',
            'normalizedAt', (cast(strftime('%s', 'now') as integer) * 1000)
          )
        )
      ),
      updated_at = (cast(strftime('%s', 'now') as integer) * 1000),
      index_status = 'pending',
      index_error = ''
    WHERE kind = 'knowledge';
  `,
}
