import { randomUUID } from 'node:crypto'

import { streamText } from 'ai'

import { buildMemoryTemplateMetadata } from '@velaros/core/memory/memoryTemplateContract'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { isRecord } from '@velaros/core/utils/unknownJsonRecord'
import type { MemoryDomain } from '@velaros/memory-knowledge'
import { AgentModelResolver } from '@velaros/model-runtime'

import { isMemoryKind } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type {
  JsonObject,
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@shared/types'

import type { ConfigService } from '../config/Service'

const log = Log.tag('MemoryCurationService')
const AiSdkMaxRetries = 0
const CurationMaxGeneratedChars = 12_000
const CurationMaxInputContentChars = 32_000
const CurationModelTimeoutMs = 12_000
const CurationMaxMemories = 6
const CurationMaxTitleChars = 96
const CurationMaxSummaryChars = 220
const CurationMaxContentChars = 1_900
const CurationMergedContentMaxChars = 2_400
const CurationSplitThresholdChars = 2_600
const AutoMergeCandidateLimit = 8
const AutoMergeConfidenceThreshold = 0.82

interface NormalizedMemoryInput {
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

interface MemoryScope {
  workspaceRoot?: string
  taskKey?: string
}

interface MemoryMergeDecision {
  existing: MemoryRecord
  reason: string
  confidence: number
}

/**
 * 记忆写入治理服务。
 *
 * 应用层写入先经过模型清洗、本地兜底拆分/压缩、相关记忆检索和合并决策，
 * 最后才下沉到领域层索引。这样手动添加、聊天问答沉淀和后续入口能共享同一套边界。
 */
class MemoryCurationService {
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    private readonly memoryDomainService: MemoryDomain,
    private readonly configService: ConfigService
  ) {}

  public async upsertCuratedMemory(
    input: MemoryUpsertInput,
    options: MemoryCurationWriteOptions = {}
  ): Promise<MemoryCurationWriteResult> {
    const baseInput = this.normalizeInput(input)
    const allowSplit = options.allowSplit ?? !baseInput.id
    const curatedDrafts = await this.curateMemoryInput(
      baseInput,
      allowSplit,
      options.useModelCuration ?? true
    )
    const drafts = this.normalizeDrafts(curatedDrafts, baseInput, allowSplit)
    const splitGroupId = !baseInput.id && drafts.length > 1 ? randomUUID() : ''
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
      const writeInput = upsertInput.id
        ? upsertInput
        : await this.resolveMergedMemoryInput(
            upsertInput,
            new Set(savedRecords.map((record) => record.id))
          )
      const record = await this.memoryDomainService.upsertMemory(writeInput)
      savedRecords.push(record)
    }

    const primary = savedRecords[0]
    if (!primary) {
      throw new AppError('VALIDATION', '没有可保存的记忆内容。')
    }

    return {
      primary,
      records: savedRecords,
    }
  }

  private normalizeInput(input: MemoryUpsertInput): NormalizedMemoryInput {
    const title = input.title.trim()
    const content = this.sanitizeMemoryContent(input.content.trim())
    const source = input.source?.trim() ?? ''
    const tags = this.normalizeTags(input.tags ?? [])

    if (title.isBlank) {
      throw new AppError('VALIDATION', '记忆标题不能为空')
    }

    if (content.isBlank) {
      throw new AppError('VALIDATION', '记忆内容不能为空')
    }

    return {
      id: input.id?.trim() || undefined,
      kind: input.kind,
      title,
      summary: input.summary?.trim() ?? '',
      content,
      source,
      tags,
      metadata: buildMemoryTemplateMetadata({
        metadata: this.normalizeJsonObject(input.metadata),
        kind: input.kind,
        title,
        content,
        source,
        tags,
      }),
    }
  }

  private async curateMemoryInput(
    input: NormalizedMemoryInput,
    allowSplit: boolean,
    useModelCuration: boolean
  ): Promise<CuratedMemoryDraft[]> {
    if (!useModelCuration) {
      return this.buildFallbackDrafts(input, allowSplit)
    }

    const timers = new TimerScope({ name: 'MemoryCurationService.curate' })

    try {
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
      const text = await timers.withTimeout(
        CurationModelTimeoutMs,
        (abortSignal) =>
          this.generateCurationText({
            model: runtime.provider(runtime.model, runtime.modelRequestOptions),
            prompt: this.buildCurationPrompt(input, allowSplit),
            abortSignal,
          }),
        { timeoutMessage: '记忆清洗模型调用超时。' }
      )

      return this.parseCuratedDrafts(text, input)
    } catch (error) {
      log.warn('模型清洗记忆失败，使用确定性兜底', {
        error: AppError.getMessage(error),
      })
      return this.buildFallbackDrafts(input, allowSplit)
    } finally {
      timers.dispose()
    }
  }

  private async generateCurationText(args: {
    model: Parameters<typeof streamText>[0]['model']
    prompt: string
    abortSignal: AbortSignal
  }): Promise<string> {
    const stream = streamText({
      model: args.model,
      system: [
        '你是生产环境的记忆清洗助手，负责把原始输入整理成边界清晰、可长期复用的记忆记录。',
        '只保留稳定事实、偏好、决策、约束、纠错、项目/任务上下文和未来可复用步骤；删除寒暄、重复、临时过程、猜测、密钥凭据和敏感原文。',
        '同一主题合并压缩成一条；不同主题拆成多条。每条记忆必须有单一主题和清楚边界。',
        '分层：session=本会话/短期过程，task=具体任务，project=项目范围事实与约定，user=跨项目偏好；禁止输出 knowledge 等非列枚举值。',
        '使用原输入的主要语言输出。只返回严格 JSON，不要输出 Markdown 代码块或额外解释。',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: args.prompt,
        },
      ],
      maxRetries: AiSdkMaxRetries,
      abortSignal: args.abortSignal,
      onError: () => undefined,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
      if (text.length > CurationMaxGeneratedChars) {
        break
      }
    }

    return text
  }

  private buildCurationPrompt(input: NormalizedMemoryInput, allowSplit: boolean): string {
    return [
      allowSplit
        ? `请把下面的原始记忆输入清洗为 1-${CurationMaxMemories} 条记忆。`
        : '请把下面的原始记忆输入清洗为 1 条记忆，不要拆分。',
      '',
      'JSON 字段要求：',
      '- memories：数组；每个元素都是一条边界清晰的记忆。',
      '- kind：沿用输入 kind，除非输入明显放错层级；只能在 session、user、project、task 四者中调整。',
      '- memoryCategory：semantic、episodic、procedural 三选一；事实/偏好用 semantic，经历/会话用 episodic，规则/步骤用 procedural。',
      '- memorySubtype：只能使用偏好、稳定事实、项目决策、任务状态、流程、纠错、实体画像、问答摘要、编码会话这些枚举值之一。',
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
        content: this.truncateText(input.content, CurationMaxInputContentChars),
      }),
    ].join('\n')
  }

  private parseCuratedDrafts(rawText: string, input: NormalizedMemoryInput): CuratedMemoryDraft[] {
    const parsed = JSON.parse(this.extractJsonObjectText(rawText)) as Record<string, unknown>
    const rawMemories = Array.isArray(parsed.memories) ? parsed.memories : [parsed]
    const drafts: CuratedMemoryDraft[] = []

    for (const rawMemory of rawMemories) {
      if (!this.isJsonObject(rawMemory)) {
        continue
      }

      const title = this.readString(rawMemory.title, input.title)
      const content = this.sanitizeMemoryContent(this.readString(rawMemory.content, input.content))
      if (title.isBlank || content.isBlank) {
        continue
      }

      const tags = this.normalizeTags([
        ...input.tags,
        ...this.readStringArray(rawMemory.tags),
      ]).slice(0, 12)
      const metadataPatch = this.normalizeJsonObject(rawMemory.metadataPatch)

      drafts.push({
        kind: this.normalizeKind(rawMemory.kind, input.kind),
        title,
        summary: this.readString(rawMemory.summary, input.summary || this.summarizeText(content)),
        content,
        source: this.readString(rawMemory.source, input.source),
        tags,
        metadata: buildMemoryTemplateMetadata({
          metadata: {
            ...input.metadata,
            ...metadataPatch,
          },
          kind: this.normalizeKind(rawMemory.kind, input.kind),
          title,
          content,
          source: this.readString(rawMemory.source, input.source),
          tags,
          category: rawMemory.memoryCategory,
          subtype: rawMemory.memorySubtype,
          confidence: rawMemory.confidence,
          sensitivity: rawMemory.sensitivity,
          evidence: rawMemory.evidence ?? metadataPatch.evidence,
          expiresAt: rawMemory.expiresAt ?? metadataPatch.expiresAt,
          reviewAfter: rawMemory.reviewAfter ?? metadataPatch.reviewAfter,
          mergeKey: rawMemory.mergeKey ?? metadataPatch.mergeKey,
        }),
      })
    }

    return drafts
  }

  private normalizeDrafts(
    drafts: CuratedMemoryDraft[],
    input: NormalizedMemoryInput,
    allowSplit: boolean
  ): CuratedMemoryDraft[] {
    const sourceDrafts = !drafts.isEmpty ? drafts : this.buildFallbackDrafts(input, allowSplit)
    const normalized: CuratedMemoryDraft[] = []

    for (const draft of sourceDrafts) {
      const baseDraft: CuratedMemoryDraft = {
        kind: draft.kind,
        title: this.truncateText(draft.title.trim() || input.title, CurationMaxTitleChars),
        summary: this.truncateText(
          draft.summary.trim() || this.summarizeText(draft.content),
          CurationMaxSummaryChars
        ),
        content: draft.content.trim(),
        source: draft.source.trim() || input.source,
        tags: this.normalizeTags(draft.tags).slice(0, 12),
        metadata: this.normalizeJsonObject(draft.metadata),
      }

      if (allowSplit && baseDraft.content.length > CurationSplitThresholdChars) {
        normalized.push(...this.splitLongDraft(baseDraft))
      } else {
        normalized.push({
          ...baseDraft,
          content: this.compressContent(baseDraft.content, CurationMaxContentChars),
        })
      }
    }

    const limited = normalized.slice(0, allowSplit ? CurationMaxMemories : 1)
    return !limited.isEmpty ? limited : this.buildFallbackDrafts(input, allowSplit)
  }

  private buildFallbackDrafts(
    input: NormalizedMemoryInput,
    allowSplit: boolean
  ): CuratedMemoryDraft[] {
    const draft: CuratedMemoryDraft = {
      kind: input.kind,
      title: input.title,
      summary: input.summary || this.summarizeText(input.content),
      content: input.content,
      source: input.source,
      tags: input.tags,
      metadata: input.metadata,
    }

    if (allowSplit && input.content.length > CurationSplitThresholdChars) {
      return this.splitLongDraft(draft)
    }

    return [
      {
        ...draft,
        content: this.compressContent(draft.content, CurationMaxContentChars),
      },
    ]
  }

  private splitLongDraft(draft: CuratedMemoryDraft): CuratedMemoryDraft[] {
    const chunks = this.splitContentIntoBoundedChunks(draft.content, CurationMaxContentChars)
    const total = Math.min(chunks.length, CurationMaxMemories)

    return chunks.slice(0, CurationMaxMemories).map((chunk, index) => {
      const boundary = this.extractBoundaryLabel(chunk, index)
      return {
        ...draft,
        title: this.truncateText(`${draft.title}（${index + 1}/${total}）`, CurationMaxTitleChars),
        summary: this.truncateText(
          total > 1 ? `${draft.summary || draft.title}：${boundary}` : draft.summary,
          CurationMaxSummaryChars
        ),
        content: this.compressContent(chunk, CurationMaxContentChars),
        metadata: {
          ...draft.metadata,
          boundary,
        },
      }
    })
  }

  private splitContentIntoBoundedChunks(content: string, maxLength: number): string[] {
    const blocks = content
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter((block) => !block.isBlank)
      .flatMap((block) =>
        block.length > maxLength ? this.splitOversizedBlock(block, maxLength) : [block]
      )
    const chunks: string[] = []
    let current = ''

    for (const block of blocks) {
      const next = current ? `${current}\n\n${block}` : block
      if (next.length <= maxLength) {
        current = next
        continue
      }

      if (!current.isBlank) {
        chunks.push(current)
      }
      current = block
    }

    if (!current.isBlank) {
      chunks.push(current)
    }

    return !chunks.isEmpty ? chunks : [this.truncateText(content, maxLength)]
  }

  private splitOversizedBlock(block: string, maxLength: number): string[] {
    const lines = block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => !line.isBlank)
    if (lines.length <= 1) {
      const chunks: string[] = []
      for (let index = 0; index < block.length; index += maxLength) {
        chunks.push(block.slice(index, index + maxLength).trim())
      }
      return chunks
    }

    const chunks: string[] = []
    let current = ''
    for (const line of lines) {
      if (line.length > maxLength) {
        if (!current.isBlank) {
          chunks.push(current)
          current = ''
        }
        for (let index = 0; index < line.length; index += maxLength) {
          chunks.push(line.slice(index, index + maxLength).trim())
        }
        continue
      }

      const next = current ? `${current}\n${line}` : line
      if (next.length <= maxLength) {
        current = next
        continue
      }

      if (!current.isBlank) {
        chunks.push(current)
      }
      current = line
    }

    if (!current.isBlank) {
      chunks.push(current)
    }

    return chunks
  }

  private buildCuratedUpsertInput(args: {
    baseInput: NormalizedMemoryInput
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
      curatedAt: Date.now(),
      curationVersion: 1,
      ...(curationSource ? { curationSource } : {}),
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
    const query = this.buildMemorySearchQuery(input)
    if (query.isBlank) {
      return input
    }

    const scope = this.extractMemoryScope(input)
    const candidates = (
      await this.memoryDomainService.searchMemories(query, {
        kinds: [input.kind],
        limit: AutoMergeCandidateLimit,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })
    ).filter((candidate) => !excludeMemoryIds.has(candidate.id))
    const decision = this.findAutoMergeCandidate(input, candidates)

    if (!decision) {
      return input
    }

    return this.buildMergedMemoryInput(input, decision.existing, decision)
  }

  private findAutoMergeCandidate(
    input: MemoryUpsertInput,
    candidates: MemorySearchResult[]
  ): Nullable<MemoryMergeDecision> {
    const scored = candidates
      .filter((candidate) => candidate.kind === input.kind)
      .map((candidate) => ({
        candidate,
        ...this.scoreMemoryMergeCandidate(input, candidate),
      }))
      .sort((left, right) => right.confidence - left.confidence)

    const best = scored[0]
    if (!best || best.confidence < AutoMergeConfidenceThreshold) {
      return null
    }

    return {
      existing: best.candidate,
      reason: best.reason,
      confidence: best.confidence,
    }
  }

  private scoreMemoryMergeCandidate(
    input: MemoryUpsertInput,
    candidate: MemorySearchResult
  ): { confidence: number; reason: string } {
    const inputTitle = this.normalizeMatchText(input.title)
    const candidateTitle = this.normalizeMatchText(candidate.title)

    if (inputTitle && candidateTitle && inputTitle === candidateTitle) {
      return { confidence: 1, reason: 'title-exact' }
    }

    const titleOverlap = this.calculateOverlapScore(input.title, candidate.title)
    const topicOverlap = this.calculateOverlapScore(
      [input.title, input.summary ?? ''].join('\n'),
      [candidate.title, candidate.summary].join('\n')
    )
    const bodyOverlap = this.calculateOverlapScore(
      input.content,
      [candidate.summary, candidate.content].join('\n')
    )
    const tagOverlap = this.calculateTagOverlapScore(input.tags, candidate.tags)

    if (this.containsComparableText(input.content, candidate.content)) {
      return { confidence: 0.9, reason: 'content-contained' }
    }

    if (titleOverlap >= 0.82 && candidate.score >= 0.45) {
      return { confidence: 0.92, reason: 'title-overlap' }
    }

    const lexicalOverlap = Math.max(titleOverlap, topicOverlap, bodyOverlap * 0.75)
    return {
      confidence: candidate.score * 0.58 + lexicalOverlap * 0.32 + tagOverlap * 0.1,
      reason:
        tagOverlap > 0 && lexicalOverlap >= 0.45
          ? 'search-and-tag-overlap'
          : 'search-and-text-overlap',
    }
  }

  private buildMergedMemoryInput(
    input: MemoryUpsertInput,
    existing: MemoryRecord,
    decision: MemoryMergeDecision
  ): MemoryUpsertInput {
    return {
      id: existing.id,
      kind: input.kind,
      title: input.title,
      summary: this.mergeSummary(existing.summary, input.summary),
      content: this.compressContent(
        this.mergeContent(existing.content, input.content),
        CurationMergedContentMaxChars
      ),
      source: input.source?.trim() || existing.source,
      tags: this.mergeUniqueStrings([...(existing.tags ?? []), ...(input.tags ?? [])], 24),
      metadata: {
        ...existing.metadata,
        ...this.normalizeJsonObject(input.metadata),
        lastMergedAt: Date.now(),
        lastMergeReason: decision.reason,
        lastMergeConfidence: Number(decision.confidence.toFixed(3)),
      },
    }
  }

  private buildMemorySearchQuery(input: MemoryUpsertInput): string {
    return [input.title, input.summary, input.tags?.join(' '), input.content.slice(0, 900)]
      .filter((part): part is string => !!part && !part.isBlank)
      .join('\n')
      .slice(0, 1_200)
  }

  private extractMemoryScope(input: MemoryUpsertInput): MemoryScope {
    const metadata = this.normalizeJsonObject(input.metadata)
    const workspaceRoot = this.readString(metadata.workspaceRoot, '')
    const taskKey = this.readString(metadata.taskKey, '')

    return {
      workspaceRoot: workspaceRoot || undefined,
      taskKey: taskKey || undefined,
    }
  }

  private mergeSummary(existingSummary: string, incomingSummary = ''): string {
    const existing = existingSummary.trim()
    const incoming = incomingSummary.trim()
    if (!existing) return incoming
    if (!incoming) return existing

    const existingKey = this.normalizeKeyText(existing)
    const incomingKey = this.normalizeKeyText(incoming)
    if (existingKey.includes(incomingKey)) return existing
    if (incomingKey.includes(existingKey)) return incoming

    return incoming
  }

  private mergeContent(existingContent: string, incomingContent: string): string {
    const existing = existingContent.trim()
    const incoming = incomingContent.trim()
    if (!existing) return incoming
    if (!incoming) return existing

    const existingKey = this.normalizeKeyText(existing)
    const incomingKey = this.normalizeKeyText(incoming)
    if (existingKey.includes(incomingKey)) return existing
    if (incomingKey.includes(existingKey)) return incoming

    const existingLineKeys = new Set(
      existing
        .split(/\r?\n/)
        .map((line) => this.normalizeKeyText(line))
        .filter((line) => line.length > 0)
    )
    const incomingLines = incoming
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => {
        const key = this.normalizeKeyText(line)
        return key.length > 0 && !existingLineKeys.has(key)
      })

    return !incomingLines.isEmpty
      ? [existing, '补充更新', incomingLines.join('\n')].join('\n\n')
      : existing
  }

  private compressContent(content: string, maxLength: number): string {
    const normalizedLines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => !line.isBlank)
    const uniqueLines = this.mergeUniqueStrings(normalizedLines, 80)
    const compacted = uniqueLines.length
      ? uniqueLines.join('\n')
      : content.replace(/\s+/g, ' ').trim()

    return this.truncateText(compacted, maxLength)
  }

  private sanitizeMemoryContent(content: string): string {
    return content
      .replace(
        /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
        '[redacted-private-key]'
      )
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-api-key]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, 'Bearer [redacted-token]')
      .replace(
        /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*["']?[^"'\s,;，。]+/gi,
        '$1=[redacted]'
      )
  }

  private summarizeText(value: string): string {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) {
      return '可长期复用的记忆。'
    }

    const sentenceEnd = normalized.search(/[。！？.!?](\s|$)/)
    const sentence =
      sentenceEnd >= 0
        ? normalized.slice(0, sentenceEnd + 1)
        : normalized.slice(0, CurationMaxSummaryChars)

    return this.truncateText(sentence, CurationMaxSummaryChars)
  }

  private extractBoundaryLabel(content: string, index: number): string {
    const line = content
      .split(/\r?\n/)
      .map((item) =>
        item
          .trim()
          .replace(/^#+\s*/, '')
          .replace(/^[-*]\s*/, '')
      )
      .find((item) => !item.isBlank)

    return this.truncateText(line || `part-${index + 1}`, 80)
  }

  private extractJsonObjectText(rawText: string): string {
    const text = rawText.trim()
    const firstBrace = text.indexOf('{')
    const lastBrace = text.lastIndexOf('}')

    if (firstBrace < 0 || lastBrace <= firstBrace) {
      throw new AppError('VALIDATION', '模型没有返回可解析的记忆清洗 JSON。')
    }

    return text.slice(firstBrace, lastBrace + 1)
  }

  private normalizeKind(value: unknown, fallback: MemoryKind): MemoryKind {
    return isMemoryKind(value) ? value : fallback
  }

  private normalizeJsonObject(value: unknown): JsonObject {
    return this.isJsonObject(value) ? value : {}
  }

  private isJsonObject(value: unknown): value is JsonObject {
    return isRecord(value)
  }

  private readString(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value.trim() : fallback
  }

  private readStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value.filter((item): item is string => typeof item === 'string')
  }

  private normalizeTags(tags: string[]): string[] {
    return this.mergeUniqueStrings(
      tags
        .map((tag) =>
          tag
            .trim()
            .replace(/\s+/g, '-')
            .replace(/[，,]+/g, '')
            .slice(0, 48)
        )
        .filter((tag) => !tag.isBlank),
      24
    )
  }

  private mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
    const merged: string[] = []
    const seen = new Set<string>()

    for (const value of values) {
      const normalizedValue = value?.trim()
      if (!normalizedValue) {
        continue
      }

      const key = this.normalizeMatchText(normalizedValue)
      if (seen.has(key)) {
        continue
      }

      seen.add(key)
      merged.push(normalizedValue)
      if (merged.length >= limit) {
        break
      }
    }

    return merged
  }

  private normalizeMatchText(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  private normalizeKeyText(value: string): string {
    return this.normalizeMatchText(value).replace(/\s+/g, '')
  }

  private extractTokens(value: string): Set<string> {
    const tokens = new Set<string>()
    const words = this.normalizeMatchText(value).match(/[\p{L}\p{N}]+/gu) ?? []

    for (const word of words) {
      const hanChars = word.match(/\p{Script=Han}/gu) ?? []
      if (hanChars.length === 1) {
        tokens.add(hanChars[0])
      }
      for (let index = 0; index < hanChars.length - 1; index += 1) {
        tokens.add(`${hanChars[index]}${hanChars[index + 1]}`)
      }

      const nonHan = word.replace(/\p{Script=Han}/gu, '')
      if (nonHan.length >= 2) {
        tokens.add(nonHan)
      } else if (!hanChars.length && word.length >= 2) {
        tokens.add(word)
      }
    }

    return tokens
  }

  private calculateOverlapScore(left: string, right: string): number {
    const leftTokens = this.extractTokens(left)
    const rightTokens = this.extractTokens(right)
    if (!leftTokens.size || !rightTokens.size) {
      return 0
    }

    let intersection = 0
    for (const token of leftTokens) {
      if (rightTokens.has(token)) {
        intersection += 1
      }
    }

    return intersection / Math.min(leftTokens.size, rightTokens.size)
  }

  private calculateTagOverlapScore(leftTags: string[] = [], rightTags: string[] = []): number {
    const left = new Set(leftTags.map((tag) => this.normalizeMatchText(tag)).filter(Boolean))
    const right = new Set(rightTags.map((tag) => this.normalizeMatchText(tag)).filter(Boolean))
    if (!left.size || !right.size) {
      return 0
    }

    let intersection = 0
    for (const tag of left) {
      if (right.has(tag)) {
        intersection += 1
      }
    }

    return intersection / Math.min(left.size, right.size)
  }

  private containsComparableText(left: string, right: string): boolean {
    const normalizedLeft = this.normalizeKeyText(left)
    const normalizedRight = this.normalizeKeyText(right)
    if (normalizedLeft.length < 16 || normalizedRight.length < 16) {
      return false
    }

    return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)
  }

  private truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) {
      return value
    }

    return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
  }
}

export { MemoryCurationService }
export type { MemoryCurationWriteResult }
