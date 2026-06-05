import {
  isMemoryPromotionState,
  MEMORY_PROMOTION_META_SCHEMA_VERSION,
  MemoryPromotionStates,
} from '@velaros/core/constants/storage'
import type { JsonObject, MemoryPromotionMeta } from '@velaros/core/types'

type LooseOptional<T> = T | null | undefined

/** `MemoryRecord.metadata` 中沉淀契约字段名（与迁移审计 `memoryClassification` 并列）。 */
export const MEMORY_PROMOTION_METADATA_KEY = 'memoryPromotion'

/** v2 kind 归一化审计字段名。 */
export const MEMORY_CLASSIFICATION_METADATA_KEY = 'memoryClassification'

const MaxKnowledgeDocumentIds = 16
const MaxKnowledgeDocumentIdLength = 256
const MaxPromotionNoteLength = 500
const MaxWorkspaceRootLength = 4096

export function createDefaultMemoryPromotionMeta(): MemoryPromotionMeta {
  return {
    schemaVersion: MEMORY_PROMOTION_META_SCHEMA_VERSION,
    state: MemoryPromotionStates.NONE,
    knowledgeDocumentIds: [],
  }
}

function createMemoryPromotionMeta(
  state: MemoryPromotionMeta['state'],
  knowledgeDocumentIds: string[],
  optionalFields: Pick<MemoryPromotionMeta, 'workspaceRoot' | 'updatedAt' | 'note'> = {}
): MemoryPromotionMeta {
  const meta: MemoryPromotionMeta = {
    schemaVersion: MEMORY_PROMOTION_META_SCHEMA_VERSION,
    state,
    knowledgeDocumentIds,
  }

  if (isPresent(optionalFields.workspaceRoot)) {
    meta.workspaceRoot = optionalFields.workspaceRoot
  }
  if (isPresent(optionalFields.updatedAt)) {
    meta.updatedAt = optionalFields.updatedAt
  }
  if (isPresent(optionalFields.note)) {
    meta.note = optionalFields.note
  }

  return meta
}

function normalizeKnowledgeDocumentIds(value: unknown): Nullable<string[]> {
  if (!isArray(value)) return null

  const ids: string[] = []
  const seen = new Set<string>()

  for (const item of value) {
    if (!isString(item)) return null

    const id = item.trim()
    if (!id || id.length > MaxKnowledgeDocumentIdLength) return null

    if (seen.has(id)) {
      continue
    }

    seen.add(id)
    ids.push(id)
    if (ids.length > MaxKnowledgeDocumentIds) return null
  }

  return ids
}

/** 从 metadata 解析 `memoryPromotion`，不合法或版本不匹配时由调用方使用默认契约。 */
export function parseMemoryPromotionMeta(
  metadata: LooseOptional<JsonObject>
): Nullable<MemoryPromotionMeta> {
  if (!metadata || !isObject(metadata)) return null

  const raw = metadata[MEMORY_PROMOTION_METADATA_KEY]
  if (!isPlainObject(raw)) return null

  const obj = raw
  if (obj.schemaVersion !== MEMORY_PROMOTION_META_SCHEMA_VERSION) return null

  if (!isMemoryPromotionState(obj.state)) return null

  const knowledgeDocumentIds = normalizeKnowledgeDocumentIds(obj.knowledgeDocumentIds)
  if (!isPresent(knowledgeDocumentIds)) return null

  const requiresIds =
    obj.state === MemoryPromotionStates.LINKED || obj.state === MemoryPromotionStates.SUPERSEDED
  const forbidsIds =
    obj.state === MemoryPromotionStates.NONE || obj.state === MemoryPromotionStates.CANDIDATE

  if (requiresIds && knowledgeDocumentIds.length === 0) return null

  if (forbidsIds && knowledgeDocumentIds.length > 0) return null

  let workspaceRoot: string | undefined
  if (isPresent(obj.workspaceRoot)) {
    if (!isString(obj.workspaceRoot)) return null
    const wr = obj.workspaceRoot.trim()
    if (wr.length > MaxWorkspaceRootLength) return null
    workspaceRoot = wr || undefined
  }

  let updatedAt: number | undefined
  if (isPresent(obj.updatedAt)) {
    if (!isFiniteNumber(obj.updatedAt)) return null
    updatedAt = obj.updatedAt
  }

  let note: string | undefined
  if (isPresent(obj.note)) {
    if (!isString(obj.note)) return null
    const n = obj.note.trim()
    if (n.length > MaxPromotionNoteLength) return null
    note = n || undefined
  }

  return createMemoryPromotionMeta(obj.state, knowledgeDocumentIds, {
    workspaceRoot,
    updatedAt,
    note,
  })
}

/**
 * 归一化后写回 metadata；用于 IPC / 服务在 upsert 前收口字段。
 * `linked` / `superseded` 且无文档 id 时抛错，防止半吊子沉淀状态落库。
 */
export function normalizeMemoryPromotionMetaForWrite(
  input: MemoryPromotionMeta
): MemoryPromotionMeta {
  const knowledgeDocumentIds = normalizeKnowledgeDocumentIds(input.knowledgeDocumentIds)
  if (!isPresent(knowledgeDocumentIds)) {
    throw new Error('MemoryPromotionMeta.knowledgeDocumentIds 必须为字符串数组')
  }

  const requiresIds =
    input.state === MemoryPromotionStates.LINKED || input.state === MemoryPromotionStates.SUPERSEDED
  if (requiresIds && knowledgeDocumentIds.length === 0) {
    throw new Error(
      'MemoryPromotionMeta：state 为 linked 或 superseded 时必须提供 knowledgeDocumentIds'
    )
  }

  const forbidsIds =
    input.state === MemoryPromotionStates.NONE || input.state === MemoryPromotionStates.CANDIDATE
  if (forbidsIds && knowledgeDocumentIds.length > 0) {
    throw new Error(
      'MemoryPromotionMeta：state 为 none 或 candidate 时 knowledgeDocumentIds 必须为空'
    )
  }

  if (!isMemoryPromotionState(input.state)) {
    throw new Error('MemoryPromotionMeta.state 非法')
  }

  if (input.schemaVersion !== MEMORY_PROMOTION_META_SCHEMA_VERSION) {
    throw new Error('MemoryPromotionMeta.schemaVersion 不受支持')
  }

  let workspaceRoot: string | undefined
  if (isPresent(input.workspaceRoot)) {
    const wr = input.workspaceRoot.trim()
    if (wr.length > MaxWorkspaceRootLength) {
      throw new Error('MemoryPromotionMeta.workspaceRoot 过长')
    }
    workspaceRoot = wr || undefined
  }

  let note: string | undefined
  if (isPresent(input.note)) {
    const n = input.note.trim()
    if (n.length > MaxPromotionNoteLength) {
      throw new Error('MemoryPromotionMeta.note 过长')
    }
    note = n || undefined
  }

  let updatedAt: number | undefined
  if (isPresent(input.updatedAt)) {
    if (!isFiniteNumber(input.updatedAt)) {
      throw new Error('MemoryPromotionMeta.updatedAt 非法')
    }
    updatedAt = input.updatedAt
  }

  return createMemoryPromotionMeta(input.state, knowledgeDocumentIds, {
    workspaceRoot,
    updatedAt,
    note,
  })
}

/** 将归一化后的沉淀契约合并进 metadata（浅合并顶层键）。 */
export function withMemoryPromotionMetadata(
  metadata: LooseOptional<JsonObject>,
  promotion: MemoryPromotionMeta
): JsonObject {
  const normalized = normalizeMemoryPromotionMetaForWrite(promotion)
  return {
    ...(metadata ?? {}),
    [MEMORY_PROMOTION_METADATA_KEY]: normalized,
  }
}
