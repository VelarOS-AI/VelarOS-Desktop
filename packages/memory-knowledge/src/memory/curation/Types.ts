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
}

interface MemoryCurationWriteResult {
  primary: MemoryRecord
  records: MemoryRecord[]
}

type MemoryCurationModelAdapter = (input: {
  prompt: string
  abortSignal: AbortSignal
}) => Promise<string>

interface MemoryCurationPipelineOptions {
  modelAdapter?: MemoryCurationModelAdapter
  now?: () => number
  createId?: () => string
}

type MemoryCurationUpsertInput = MemoryUpsertInput

export type {
  CuratedMemoryDraft,
  MemoryCurationModelAdapter,
  MemoryCurationPipelineOptions,
  MemoryCurationUpsertInput,
  MemoryCurationWriteOptions,
  MemoryCurationWriteResult,
  NormalizedMemoryCurationInput,
}
