import type { JsonObject, MemoryKind, MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'

interface NormalizedMemoryCurationInput {
  id?: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  metadata: JsonObject
}

interface CuratedMemoryDraft {
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  metadata: JsonObject
}

interface MemoryCurationWriteOptions {
  allowSplit?: boolean
  curationSource?: string
  useModelCuration?: boolean
  autoMerge?: boolean
}

interface MemoryCurationWriteResult {
  primary: MemoryRecord
  records: MemoryRecord[]
}

interface MemoryCurationModelDraftObject {
  memories?: unknown
  drafts?: unknown
  [key: string]: unknown
}

type MemoryCurationModelOutput = string | MemoryCurationModelDraftObject

type MemoryCurationModelAdapter = (input: {
  prompt: string
  abortSignal: AbortSignal
}) => Promise<MemoryCurationModelOutput>

interface MemoryCurationPipelineOptions {
  modelAdapter?: MemoryCurationModelAdapter
  now?: () => number
  createId?: () => string
}

type MemoryCurationUpsertInput = MemoryUpsertInput

export type {
  CuratedMemoryDraft,
  MemoryCurationModelAdapter,
  MemoryCurationModelDraftObject,
  MemoryCurationModelOutput,
  MemoryCurationPipelineOptions,
  MemoryCurationUpsertInput,
  MemoryCurationWriteOptions,
  MemoryCurationWriteResult,
  NormalizedMemoryCurationInput,
}
