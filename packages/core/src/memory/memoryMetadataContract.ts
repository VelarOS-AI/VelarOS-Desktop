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

function normalizeKnowledgeDocumentIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null
  }

  const ids: string[] = []
  const seen = new Set<string>()

  for (const item of value) {
    if (typeof item !== 'string') {
      return null
    }

    const id = item.trim()
    if (!id || id.length > MaxKnowledgeDocumentIdLength) {
      return null
    }

    if (seen.has(id)) {
      continue
    }

    seen.add(id)
    ids.push(id)
    if (ids.length > MaxKnowledgeDocumentIds) {
      return null
    }
  }

  return ids
}

/**
 * 从 metadata 解析 `memoryPromotion`；不合法或版本不匹配时返回 null（调用方使用默认契约）。
 */
export function parseMemoryPromotionMeta(
  metadata: LooseOptional<JsonObject>
): MemoryPromotionMeta | null {
  if (!metadata || typeof metadata !== 'object') {
    return null
  }

  const raw = metadata[MEMORY_PROMOTION_METADATA_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }

  const obj = raw as Record<string, unknown>
  if (obj.schemaVersion !== MEMORY_PROMOTION_META_SCHEMA_VERSION) {
    return null
  }

  if (!isMemoryPromotionState(obj.state)) {
    return null
  }

  const knowledgeDocumentIds = normalizeKnowledgeDocumentIds(obj.knowledgeDocumentIds)
  if (knowledgeDocumentIds === null) {
    return null
  }

  const requiresIds =
    obj.state === MemoryPromotionStates.LINKED || obj.state === MemoryPromotionStates.SUPERSEDED
  const forbidsIds =
    obj.state === MemoryPromotionStates.NONE || obj.state === MemoryPromotionStates.CANDIDATE

  if (requiresIds && knowledgeDocumentIds.length === 0) {
    return null
  }

  if (forbidsIds && knowledgeDocumentIds.length > 0) {
    return null
  }

  let workspaceRoot: string | undefined
  if (obj.workspaceRoot !== undefined) {
    if (typeof obj.workspaceRoot !== 'string') {
      return null
    }
    const wr = obj.workspaceRoot.trim()
    if (wr.length > MaxWorkspaceRootLength) {
      return null
    }
    workspaceRoot = wr || undefined
  }

  let updatedAt: number | undefined
  if (obj.updatedAt !== undefined) {
    if (typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt)) {
      return null
    }
    updatedAt = obj.updatedAt
  }

  let note: string | undefined
  if (obj.note !== undefined) {
    if (typeof obj.note !== 'string') {
      return null
    }
    const n = obj.note.trim()
    if (n.length > MaxPromotionNoteLength) {
      return null
    }
    note = n || undefined
  }

  return {
    schemaVersion: MEMORY_PROMOTION_META_SCHEMA_VERSION,
    state: obj.state,
    knowledgeDocumentIds,
    ...(workspaceRoot ? { workspaceRoot } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(note ? { note } : {}),
  }
}

/**
 * 归一化后写回 metadata；用于 IPC / 服务在 upsert 前收口字段。
 * `linked` / `superseded` 且无文档 id 时抛错，防止半吊子沉淀状态落库。
 */
export function normalizeMemoryPromotionMetaForWrite(
  input: MemoryPromotionMeta
): MemoryPromotionMeta {
  const knowledgeDocumentIds = normalizeKnowledgeDocumentIds(input.knowledgeDocumentIds)
  if (knowledgeDocumentIds === null) {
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
  if (input.workspaceRoot !== undefined) {
    const wr = input.workspaceRoot.trim()
    if (wr.length > MaxWorkspaceRootLength) {
      throw new Error('MemoryPromotionMeta.workspaceRoot 过长')
    }
    workspaceRoot = wr || undefined
  }

  let note: string | undefined
  if (input.note !== undefined) {
    const n = input.note.trim()
    if (n.length > MaxPromotionNoteLength) {
      throw new Error('MemoryPromotionMeta.note 过长')
    }
    note = n || undefined
  }

  let updatedAt: number | undefined
  if (input.updatedAt !== undefined) {
    if (typeof input.updatedAt !== 'number' || !Number.isFinite(input.updatedAt)) {
      throw new Error('MemoryPromotionMeta.updatedAt 非法')
    }
    updatedAt = input.updatedAt
  }

  return {
    schemaVersion: MEMORY_PROMOTION_META_SCHEMA_VERSION,
    state: input.state,
    knowledgeDocumentIds,
    ...(workspaceRoot ? { workspaceRoot } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(note ? { note } : {}),
  }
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
