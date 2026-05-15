import { MemoryKinds } from '@velaros/core/constants/storage'
import type { JsonObject, MemoryKind } from '@velaros/core/types'

export const MEMORY_TEMPLATE_VERSION = 1 as const

export const MemoryTemplateCategories = {
  SEMANTIC: 'semantic',
  EPISODIC: 'episodic',
  PROCEDURAL: 'procedural',
} as const

export type MemoryTemplateCategory =
  (typeof MemoryTemplateCategories)[keyof typeof MemoryTemplateCategories]

export const MemoryTemplateSubtypes = {
  PREFERENCE: 'preference',
  STABLE_FACT: 'stable_fact',
  PROJECT_DECISION: 'project_decision',
  TASK_STATE: 'task_state',
  PROCEDURE: 'procedure',
  CORRECTION: 'correction',
  ENTITY_PROFILE: 'entity_profile',
  QA_SUMMARY: 'qa_summary',
  CODING_SESSION: 'coding_session',
} as const

export type MemoryTemplateSubtype =
  (typeof MemoryTemplateSubtypes)[keyof typeof MemoryTemplateSubtypes]

export const MemoryTemplateSensitivityLevels = {
  PUBLIC: 'public',
  INTERNAL: 'internal',
  PERSONAL: 'personal',
  SECRET_CANDIDATE: 'secret_candidate',
} as const

export type MemoryTemplateSensitivity =
  (typeof MemoryTemplateSensitivityLevels)[keyof typeof MemoryTemplateSensitivityLevels]

export type MemoryTemplateEvidence = JsonObject & {
  type: string
}

export interface MemoryTemplateDefaults {
  category: MemoryTemplateCategory
  subtype: MemoryTemplateSubtype
  sensitivity: MemoryTemplateSensitivity
  confidence: number
}

export interface MemoryTemplateMetadataInput {
  metadata?: JsonObject
  kind: MemoryKind
  title?: string
  content?: string
  source?: string
  tags?: string[]
  category?: unknown
  subtype?: unknown
  confidence?: unknown
  sensitivity?: unknown
  evidence?: unknown
  expiresAt?: unknown
  reviewAfter?: unknown
  mergeKey?: unknown
}

const CATEGORY_SET = new Set<string>(Object.values(MemoryTemplateCategories))
const SUBTYPE_SET = new Set<string>(Object.values(MemoryTemplateSubtypes))
const SENSITIVITY_SET = new Set<string>(Object.values(MemoryTemplateSensitivityLevels))
const MaxEvidenceItems = 8
const MaxEvidenceArrayItems = 16
const MaxEvidenceStringLength = 500
const MaxMergeKeyLength = 256

export function isMemoryTemplateCategory(value: unknown): value is MemoryTemplateCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value)
}

export function isMemoryTemplateSubtype(value: unknown): value is MemoryTemplateSubtype {
  return typeof value === 'string' && SUBTYPE_SET.has(value)
}

export function isMemoryTemplateSensitivity(value: unknown): value is MemoryTemplateSensitivity {
  return typeof value === 'string' && SENSITIVITY_SET.has(value)
}

export function normalizeMemoryTemplateCategory(
  value: unknown,
  fallback: MemoryTemplateCategory
): MemoryTemplateCategory {
  return isMemoryTemplateCategory(value) ? value : fallback
}

export function normalizeMemoryTemplateSubtype(
  value: unknown,
  fallback: MemoryTemplateSubtype
): MemoryTemplateSubtype {
  return isMemoryTemplateSubtype(value) ? value : fallback
}

export function normalizeMemoryTemplateSensitivity(
  value: unknown,
  fallback: MemoryTemplateSensitivity
): MemoryTemplateSensitivity {
  return isMemoryTemplateSensitivity(value) ? value : fallback
}

export function normalizeMemoryTemplateConfidence(value: unknown, fallback = 0.78): number {
  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value)
        : Number.NaN
  const normalized = Number.isFinite(numericValue) ? numericValue : fallback
  const clamped = Math.max(0, Math.min(1, normalized))

  return Number(clamped.toFixed(3))
}

export function inferMemoryTemplateDefaults(input: {
  kind: MemoryKind
  source?: string
  tags?: string[]
}): MemoryTemplateDefaults {
  const source = input.source?.trim().toLowerCase() ?? ''
  const tags = new Set(
    (input.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter((tag) => !!tag)
  )

  if (source.includes('chat-qa') || tags.has('chat-qa') || tags.has('chat-qa-summary')) {
    return {
      category: MemoryTemplateCategories.SEMANTIC,
      subtype: MemoryTemplateSubtypes.QA_SUMMARY,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.82,
    }
  }

  if (source.includes('coding') || tags.has('coding') || tags.has('coding-session')) {
    return {
      category: MemoryTemplateCategories.EPISODIC,
      subtype: MemoryTemplateSubtypes.CODING_SESSION,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.84,
    }
  }

  if (tags.has('preference') || tags.has('偏好')) {
    return {
      category: MemoryTemplateCategories.SEMANTIC,
      subtype: MemoryTemplateSubtypes.PREFERENCE,
      sensitivity:
        input.kind === MemoryKinds.USER
          ? MemoryTemplateSensitivityLevels.PERSONAL
          : MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.8,
    }
  }

  if (tags.has('procedure') || tags.has('workflow') || tags.has('流程')) {
    return {
      category: MemoryTemplateCategories.PROCEDURAL,
      subtype: MemoryTemplateSubtypes.PROCEDURE,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.8,
    }
  }

  if (tags.has('correction') || tags.has('纠错')) {
    return {
      category: MemoryTemplateCategories.SEMANTIC,
      subtype: MemoryTemplateSubtypes.CORRECTION,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.86,
    }
  }

  if (input.kind === MemoryKinds.TASK) {
    return {
      category: MemoryTemplateCategories.EPISODIC,
      subtype: MemoryTemplateSubtypes.TASK_STATE,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.78,
    }
  }

  if (input.kind === MemoryKinds.SESSION) {
    return {
      category: MemoryTemplateCategories.EPISODIC,
      subtype: MemoryTemplateSubtypes.TASK_STATE,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.74,
    }
  }

  if (input.kind === MemoryKinds.PROJECT) {
    return {
      category: MemoryTemplateCategories.SEMANTIC,
      subtype: MemoryTemplateSubtypes.STABLE_FACT,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      confidence: 0.8,
    }
  }

  return {
    category: MemoryTemplateCategories.SEMANTIC,
    subtype: MemoryTemplateSubtypes.STABLE_FACT,
    sensitivity: MemoryTemplateSensitivityLevels.PERSONAL,
    confidence: 0.78,
  }
}

export function normalizeMemoryTemplateEvidence(value: unknown): MemoryTemplateEvidence[] {
  if (!Array.isArray(value)) {
    return []
  }

  const evidence: MemoryTemplateEvidence[] = []
  for (const item of value) {
    const normalized = normalizeEvidenceItem(item)
    if (!normalized) {
      continue
    }

    evidence.push(normalized)
    if (evidence.length >= MaxEvidenceItems) {
      break
    }
  }

  return evidence
}

export function buildMemoryTemplateMetadata(input: MemoryTemplateMetadataInput): JsonObject {
  const metadata = input.metadata ?? {}
  const defaults = inferMemoryTemplateDefaults({
    kind: input.kind,
    source: input.source,
    tags: input.tags,
  })
  const confidence = normalizeMemoryTemplateConfidence(
    input.confidence ?? metadata.confidence,
    defaults.confidence
  )
  const sensitivity = normalizeMemoryTemplateSensitivity(
    input.sensitivity ?? metadata.sensitivity,
    inferSensitivityFromMetadata(metadata, input.content, defaults.sensitivity)
  )
  const evidence = normalizeMemoryTemplateEvidence(input.evidence ?? metadata.evidence)
  const expiresAt = normalizeOptionalTimestamp(input.expiresAt ?? metadata.expiresAt)
  const reviewAfter = normalizeOptionalTimestamp(input.reviewAfter ?? metadata.reviewAfter)
  const mergeKey =
    normalizeMergeKey(input.mergeKey ?? metadata.mergeKey) ||
    buildDefaultMergeKey(input.kind, input.title ?? '', metadata)

  return {
    ...metadata,
    memoryTemplateVersion: MEMORY_TEMPLATE_VERSION,
    memoryCategory: normalizeMemoryTemplateCategory(
      input.category ?? metadata.memoryCategory,
      defaults.category
    ),
    memorySubtype: normalizeMemoryTemplateSubtype(
      input.subtype ?? metadata.memorySubtype,
      defaults.subtype
    ),
    confidence,
    sensitivity,
    ...(evidence.length ? { evidence } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(reviewAfter !== undefined ? { reviewAfter } : {}),
    ...(mergeKey ? { mergeKey } : {}),
  }
}

function normalizeEvidenceItem(value: unknown): MemoryTemplateEvidence | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const raw = value as Record<string, unknown>
  const type = readString(raw.type)
  if (!type) {
    return null
  }

  const normalized: MemoryTemplateEvidence = { type }
  for (const [key, itemValue] of Object.entries(raw)) {
    if (key === 'type' || key === 'content' || key === 'raw' || key === 'text') {
      continue
    }

    const nextValue = normalizeEvidenceFieldValue(itemValue)
    if (nextValue !== undefined) {
      normalized[key] = nextValue
    }
  }

  return normalized
}

function normalizeEvidenceFieldValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return truncateText(value.trim(), MaxEvidenceStringLength)
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'boolean' || value === null) {
    return value
  }

  if (Array.isArray(value)) {
    const normalized = value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => truncateText(item.trim(), MaxEvidenceStringLength))
      .filter((item) => !!item)
      .slice(0, MaxEvidenceArrayItems)

    return normalized.length ? normalized : undefined
  }

  return undefined
}

function normalizeOptionalTimestamp(value: unknown): number | null | undefined {
  if (value === null) {
    return null
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value)
  }

  if (typeof value === 'string' && value.trim()) {
    const timestamp = new Date(value.trim()).getTime()
    return Number.isFinite(timestamp) ? timestamp : undefined
  }

  return undefined
}

function normalizeMergeKey(value: unknown): string {
  if (typeof value !== 'string') {
    return ''
  }

  return truncateText(value.trim(), MaxMergeKeyLength)
}

function buildDefaultMergeKey(kind: MemoryKind, title: string, metadata: JsonObject): string {
  const normalizedTitle = normalizeKeyText(title)
  if (!normalizedTitle) {
    return ''
  }

  const workspaceRoot = readString(metadata.workspaceRoot)
  const taskKey = readString(metadata.taskKey)
  const scope = [workspaceRoot, taskKey].filter((part) => !!part).join(':')
  const key = [kind, scope, normalizedTitle].filter((part) => !!part).join(':')

  return truncateText(key, MaxMergeKeyLength)
}

function inferSensitivityFromMetadata(
  metadata: JsonObject,
  content: string | undefined,
  fallback: MemoryTemplateSensitivity
): MemoryTemplateSensitivity {
  const searchableContent = [
    content ?? '',
    ...Object.values(metadata).filter((value): value is string => typeof value === 'string'),
  ]
    .filter((value) => !!value)
    .filter((value): value is string => typeof value === 'string')
    .join('\n')

  if (searchableContent.includes('[redacted')) {
    return MemoryTemplateSensitivityLevels.SECRET_CANDIDATE
  }

  return fallback
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeKeyText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value
  }

  return value.slice(0, maxLength).trimEnd()
}
