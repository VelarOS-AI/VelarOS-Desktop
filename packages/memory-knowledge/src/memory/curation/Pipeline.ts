import { randomUUID } from 'node:crypto'

import { isMemoryKind } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import { buildMemoryTemplateMetadata } from '@velaros/core/memory/memoryTemplateContract'
import type { JsonObject, MemoryKind, MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'

import type { MemoryDomain } from '../domain'

import {
  buildDeterministicMemoryDrafts,
  CurationMaxContentChars,
  CurationMaxMemories,
  CurationMaxSummaryChars,
  CurationMaxTitleChars,
  CurationSplitThresholdChars,
  normalizeMemoryCurationInput,
} from './DeterministicCurator'
import {
  AutoMergeCandidateLimit,
  buildMemorySearchQuery,
  buildMergedMemoryInput,
  extractMemoryScope,
  findAutoMergeCandidate,
} from './MergePolicy'
import type {
  CuratedMemoryDraft,
  MemoryCurationModelOutput,
  MemoryCurationPipelineOptions,
  MemoryCurationWriteOptions,
  MemoryCurationWriteResult,
  NormalizedMemoryCurationInput,
} from './Types'

const CurationMaxInputContentChars = 32_000
const log = logRuntime.tag('MemoryCurationPipeline')

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength
    ? value
    : `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

function normalizeJsonObject(value: unknown): JsonObject {
  return isJsonObject(value) ? { ...value } : {}
}

function isJsonObject(value: unknown): value is JsonObject {
  return isPlainObject(value)
}

function readString(value: unknown, fallback: string): string {
  return isString(value) ? value.trim() : fallback
}

function readStringArray(value: unknown): string[] {
  return isArray(value) ? value.filter((item): item is string => isString(item)) : []
}

function normalizeTags(tags: string[]): string[] {
  const normalized = tags.map((tag) =>
    tag
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[，,]+/g, '')
      .slice(0, 48)
  )

  const result: string[] = []
  const seen = new Set<string>()
  for (const tag of normalized) {
    const key = tag.toLowerCase()
    if (tag.isBlank || seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(tag)
    if (result.length >= 24) {
      break
    }
  }

  return result
}

function extractJsonObjectText(rawText: string): string {
  const text = rawText.trim()
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')

  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('模型没有返回可解析的记忆清洗 JSON。')
  }

  return text.slice(firstBrace, lastBrace + 1)
}

function normalizeKind(value: unknown, fallback: MemoryKind): MemoryKind {
  return isMemoryKind(value) ? value : fallback
}

function normalizeDrafts(
  drafts: CuratedMemoryDraft[],
  input: NormalizedMemoryCurationInput,
  allowSplit: boolean
): CuratedMemoryDraft[] {
  const sourceDrafts = !drafts.isEmpty ? drafts : buildDeterministicMemoryDrafts(input, allowSplit)
  const normalized: CuratedMemoryDraft[] = []

  for (const draft of sourceDrafts) {
    const content = draft.content.trim()
    if (content.isBlank) {
      continue
    }

    const kind = normalizeKind(draft.kind, input.kind)
    const title = truncateText(draft.title.trim() || input.title, CurationMaxTitleChars)
    const source = draft.source.trim() || input.source
    const tags = normalizeTags([...input.tags, ...draft.tags]).slice(0, 12)
    const normalizedInput: NormalizedMemoryCurationInput = {
      id: input.id,
      kind,
      title,
      summary: truncateText(
        draft.summary.trim() || input.summary || title,
        CurationMaxSummaryChars
      ),
      content,
      source,
      tags,
      metadata: normalizeJsonObject(draft.metadata),
    }

    if (allowSplit && content.length > CurationSplitThresholdChars) {
      normalized.push(...buildDeterministicMemoryDrafts(normalizedInput, true))
      continue
    }

    normalized.push(...buildDeterministicMemoryDrafts(normalizedInput, false))
  }

  const limited = normalized.slice(0, allowSplit ? CurationMaxMemories : 1)
  return !limited.isEmpty ? limited : buildDeterministicMemoryDrafts(input, allowSplit)
}

class MemoryCurationPipeline {
  constructor(
    private readonly memoryDomainService: Pick<MemoryDomain, 'searchMemories' | 'upsertMemory'>,
    private readonly options: MemoryCurationPipelineOptions = {}
  ) {}

  public async upsertCuratedMemory(
    input: MemoryUpsertInput,
    options: MemoryCurationWriteOptions = {}
  ): Promise<MemoryCurationWriteResult> {
    const baseInput = normalizeMemoryCurationInput(input)
    const allowSplit = options.allowSplit ?? !baseInput.id
    const drafts = normalizeDrafts(
      await this.buildDrafts(baseInput, allowSplit, options),
      baseInput,
      allowSplit
    )
    const splitGroupId = !baseInput.id && drafts.length > 1 ? this.createId() : ''
    const savedRecords: MemoryRecord[] = []

    for (const [index, draft] of drafts.entries()) {
      const upsertInput = this.buildCuratedUpsertInput({
        baseInput,
        draft,
        index,
        count: drafts.length,
        splitGroupId,
        curationSource: options.curationSource,
      })
      let writeInput = upsertInput
      if (!upsertInput.id && options.autoMerge !== false) {
        writeInput = await this.resolveMergedMemoryInput(
          upsertInput,
          new Set(savedRecords.map((record) => record.id))
        )
      }
      const record = await this.memoryDomainService.upsertMemory(writeInput)
      savedRecords.push(record)
    }

    const primary = savedRecords[0]
    if (!primary) {
      throw new Error('没有可保存的记忆内容。')
    }

    return {
      primary,
      records: savedRecords,
    }
  }

  private createId(): string {
    return this.options.createId?.() ?? randomUUID()
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private async buildDrafts(
    input: NormalizedMemoryCurationInput,
    allowSplit: boolean,
    options: MemoryCurationWriteOptions
  ): Promise<CuratedMemoryDraft[]> {
    if (isFalse(options.useModelCuration) || !this.options.modelAdapter) return buildDeterministicMemoryDrafts(input, allowSplit)

    try {
      const abortController = new AbortController()
      const text = await this.options.modelAdapter({
        prompt: this.buildCurationPrompt(input, allowSplit),
        abortSignal: abortController.signal,
      })

      return this.parseModelDrafts(text, input)
    } catch (error) {
      log.warn('模型清洗记忆失败，使用确定性兜底', {
        error: AppError.getMessage(error),
      })
      return buildDeterministicMemoryDrafts(input, allowSplit)
    }
  }

  private buildCurationPrompt(input: NormalizedMemoryCurationInput, allowSplit: boolean): string {
    return [
      allowSplit
        ? `请把下面的原始记忆输入清洗为 1-${CurationMaxMemories} 条记忆。`
        : '请把下面的原始记忆输入清洗为 1 条记忆，不要拆分。',
      '',
      'JSON 字段要求：',
      '- memories：数组；每个元素都是一条边界清晰的记忆。',
      '- kind：沿用输入 kind，除非输入明显放错层级；只能在 session、user、project、task 四者中调整。',
      '- memoryCategory：semantic、episodic、procedural 三选一；事实/偏好用 semantic，经历/会话用 episodic，规则/步骤用 procedural。',
      '- memorySubtype：只能使用 preference、stable_fact、project_decision、task_state、procedure、correction、entity_profile、qa_summary、coding_session 这些枚举值之一。',
      `- title：不超过 ${CurationMaxTitleChars} 字符，表达单一主题。`,
      `- summary：一句话摘要，不超过 ${CurationMaxSummaryChars} 字符。`,
      `- content：结构化要点或短段落，不超过 ${CurationMaxContentChars} 字符；优先包含“结论 / 使用场景 / 边界 / 失效条件”，压缩长文本，不复制原始大段内容。`,
      '- tags：2-8 个短标签，去重，不要无意义标签。',
      '- confidence：0 到 1，表示稳定性、可复用性和来源明确性。',
      '- sensitivity：public、internal、personal、secret_candidate 之一；含密钥/凭据迹象时必须 secret_candidate，并移除敏感原文。',
      '- metadataPatch：可选 JSON 对象，只放确实有助于范围/追溯/边界的结构化字段。',
      '',
      '返回格式：',
      '{"memories":[{"kind":"project","memoryCategory":"semantic","memorySubtype":"project_decision","title":"示例标题","summary":"示例摘要","content":"示例内容","tags":["示例"],"confidence":0.9,"sensitivity":"internal","metadataPatch":{"boundary":"示例边界","evidence":[{"type":"manual-input"}]}}]}',
      '',
      '原始输入：',
      JSON.stringify({
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        source: input.source,
        tags: input.tags,
        metadata: input.metadata,
        content: truncateText(input.content, CurationMaxInputContentChars),
      }),
    ].join('\n')
  }

  private parseModelDrafts(
    output: MemoryCurationModelOutput,
    input: NormalizedMemoryCurationInput
  ): CuratedMemoryDraft[] {
    const parsed = isString(output) ? JSON.parse(extractJsonObjectText(output)) : output
    const parsedObject = normalizeJsonObject(parsed)
    const rawMemories = isArray(parsedObject.memories)
      ? parsedObject.memories
      : isArray(parsedObject.drafts)
        ? parsedObject.drafts
        : [parsedObject]
    const drafts: CuratedMemoryDraft[] = []

    for (const rawMemory of rawMemories) {
      if (!isJsonObject(rawMemory)) {
        continue
      }

      const title = readString(rawMemory.title, input.title)
      const content = readString(rawMemory.content, input.content)
      if (title.isBlank || content.isBlank) {
        continue
      }

      const kind = normalizeKind(rawMemory.kind, input.kind)
      const source = readString(rawMemory.source, input.source)
      const tags = normalizeTags([...input.tags, ...readStringArray(rawMemory.tags)]).slice(0, 12)
      const metadataPatch = normalizeJsonObject(rawMemory.metadataPatch)
      const normalized = normalizeMemoryCurationInput({
        kind,
        title,
        summary: readString(rawMemory.summary, input.summary),
        content,
        source,
        tags,
        metadata: {
          ...input.metadata,
          ...metadataPatch,
        },
      })
      const metadata = buildMemoryTemplateMetadata({
        metadata: normalized.metadata,
        kind: normalized.kind,
        title: normalized.title,
        content: normalized.content,
        source: normalized.source,
        tags: normalized.tags,
        category: rawMemory.memoryCategory,
        subtype: rawMemory.memorySubtype,
        confidence: rawMemory.confidence,
        sensitivity: rawMemory.sensitivity,
        evidence: rawMemory.evidence ?? metadataPatch.evidence,
        expiresAt: rawMemory.expiresAt ?? metadataPatch.expiresAt,
        reviewAfter: rawMemory.reviewAfter ?? metadataPatch.reviewAfter,
        mergeKey: rawMemory.mergeKey ?? metadataPatch.mergeKey,
      })

      drafts.push({
        kind: normalized.kind,
        title: normalized.title,
        summary: normalized.summary,
        content: normalized.content,
        source: normalized.source,
        tags: normalized.tags,
        metadata,
      })
    }

    return drafts
  }

  private buildCuratedUpsertInput(args: {
    baseInput: NormalizedMemoryCurationInput
    draft: CuratedMemoryDraft
    index: number
    count: number
    splitGroupId: string
    curationSource?: string
  }): MemoryUpsertInput {
    const { baseInput, draft, index, count, splitGroupId, curationSource } = args
    const metadata: JsonObject = {
      ...baseInput.metadata,
      ...draft.metadata,
      curatedAt: this.now(),
      curationVersion: 1,
      curationSource: toOptional(curationSource),
      ...(count > 1
        ? {
            curationGroupId: splitGroupId,
            curationPartIndex: index + 1,
            curationPartCount: count,
          }
        : {}),
    }

    return {
      id: baseInput.id && index === 0 ? baseInput.id : undefined,
      kind: draft.kind,
      title: draft.title,
      summary: draft.summary,
      content: draft.content,
      source: draft.source,
      tags: draft.tags,
      metadata,
    }
  }

  private async resolveMergedMemoryInput(
    input: MemoryUpsertInput,
    excludeMemoryIds: Set<string>
  ): Promise<MemoryUpsertInput> {
    const query = buildMemorySearchQuery(input)
    if (query.isBlank) return input

    const scope = extractMemoryScope(input)
    const candidates = (
      await this.memoryDomainService.searchMemories(query, {
        kinds: [input.kind],
        limit: AutoMergeCandidateLimit,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })
    ).filter((candidate) => !excludeMemoryIds.has(candidate.id))
    const decision = findAutoMergeCandidate(input, candidates)

    return decision
      ? buildMergedMemoryInput(input, decision.existing, decision, { now: () => this.now() })
      : input
  }
}

export { MemoryCurationPipeline }
