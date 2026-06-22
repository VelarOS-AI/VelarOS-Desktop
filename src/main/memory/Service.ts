import { createHash } from 'node:crypto'
import { basename } from 'node:path'

import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { analyzeAutoMemorySafety } from '@velaros/core/memory/autoMemoryHeuristics'
import {
  buildMemoryTemplateMetadata,
  MemoryTemplateCategories,
  type MemoryTemplateCategory,
  type MemoryTemplateSensitivity,
  MemoryTemplateSensitivityLevels,
  type MemoryTemplateSubtype,
  MemoryTemplateSubtypes,
  normalizeMemoryTemplateCategory,
  normalizeMemoryTemplateConfidence,
  normalizeMemoryTemplateSensitivity,
  normalizeMemoryTemplateSubtype,
} from '@velaros/core/memory/memoryTemplateContract'
import {
  type JsonObject,
  type MemoryCreateFromChatQaInput,
  type MemoryCreateFromChatQaResult,
  type MemoryDeleteAfterCheckpointInput,
  type MemoryDeleteAfterCheckpointResult,
  type MemoryDiagnostics,
  type MemoryKind,
  type MemoryListOptions,
  type MemoryOptimizeResult,
  type MemoryRecord,
  type MemoryReindexOptions,
  type MemoryReindexResult,
  type MemorySearchOptions,
  type MemorySearchResult,
  type MemoryUpsertInput,
  type ModelRequestOptions,
} from '@velaros/core/types'
import {
  normalizeSessionLineageId,
  normalizeSessionLineageIdList,
} from '@velaros/core/utils/sessionLineage'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { isRecord } from '@velaros/core/utils/unknownJsonRecord'
import type { MemoryDomain, MemoryVectors } from '@velaros/memory'
import {
  AgentModelResolver,
  type ModelRequestLanguageModel,
  ModelRequestService,
} from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import { resolveAuxiliaryModelRuntime } from '../model/AuxiliaryModelRuntime'
import { databaseManager } from '../storage/core/Database'

import { MemoryCurationService } from './Curation'

const log = Log.tag('MemoryService')
const ChatQaSummaryMaxQuestionChars = 8_000
const ChatQaSummaryMaxAnswerChars = 20_000
const ChatQaMemoryDraftTimeoutMs = 45_000
const AiSdkMaxRetries = 0
/** 自动记忆提升为全局 feedback/reference 的最低置信度，避免把低置信内容写进跨会话生效的全局记忆。 */
const GlobalAutoMemoryMinConfidence = 0.7
const ApprovedCodingRecentSessionLimit = 8
const ApprovedCodingPathLimit = 12
const ApprovedCodingCommandLimit = 8
const ApprovedCodingSymbolLimit = 8
const ApprovedCodingOutcomeLimit = 6
const ProjectChatQaMemoryContentMaxChars = 10_000
const ProjectChatQaMemoryPreservedContentMaxChars = 6_000
const ProjectChatQaMemoryLatestUpdateMaxChars = 3_600

const ChatQaMemoryDraftOutputSchema = z
  .object({
    shouldRemember: z.boolean().optional(),
    skipReason: z.string().optional(),
    title: z.string().optional(),
    summary: z.string().optional(),
    content: z.string().optional(),
    tags: z.array(z.string()).optional(),
    memoryCategory: z.string().optional(),
    memorySubtype: z.string().optional(),
    confidence: z.number().optional(),
    sensitivity: z.string().optional(),
    projectRelevant: z.boolean().optional(),
    projectRelevanceReason: z.string().optional(),
    workingAgreement: z.boolean().optional(),
    externalReference: z.boolean().optional(),
    metadataPatch: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()

interface ChatQaMemoryDraft {
  shouldRemember: boolean
  skipReason?: string
  title: string
  summary: string
  content: string
  tags: string[]
  memoryCategory?: MemoryTemplateCategory
  memorySubtype?: MemoryTemplateSubtype
  confidence?: number
  sensitivity?: MemoryTemplateSensitivity
  projectRelevant?: boolean
  projectRelevanceReason?: string
  workingAgreement?: boolean
  externalReference?: boolean
  metadataPatch?: JsonObject
}

interface ChatQaProjectContext {
  workspaceRoot: string
  projectName: string
}

interface ApprovedCodingCandidateSnapshot {
  approvedAt: number
  sessionId: string
  workspaceRoot: string
  projectName: string
  task: string
  taskKey: string
  promoteTargets: string[]
  changedPaths: string[]
  structuralPaths: string[]
  verificationNotes: string[]
  verificationCommands: string[]
  symbolHints: string[]
  suggestedToolFlow: string[]
  assistantOutcome: string
  recentEntry: string
}

interface ApprovedCodingSharedFields {
  recentSessions: string[]
  focusPaths: string[]
  structuralPaths: string[]
  verificationCommands: string[]
  preferredToolFlow: string[]
  symbolHints: string[]
  outcomeHighlights: string[]
  approvedSessionIds: string[]
}

interface ChatQaMemoryTarget {
  id?: string
  kind: MemoryKind
  source: string
  tags: string[]
  metadata: JsonObject
  existingMemory: Nullable<MemoryRecord>
  curationSource: string
  autoMerge: boolean
}

/**
 * 记忆应用服务。
 *
 * 对外提供记忆 CRUD/搜索/维护，以及“从聊天问答生成长期记忆”的应用层能力。
 * 真实读写和索引逻辑下沉到 MemoryDomain。
 */
class MemoryService {
  private readonly modelResolver = new AgentModelResolver()
  private readonly memoryCurationService: MemoryCurationService
  private chatQaMemoryDraftTimeoutMs = ChatQaMemoryDraftTimeoutMs

  constructor(
    private readonly memoryDomainService: MemoryDomain,
    private readonly memoryVectors: MemoryVectors,
    private readonly configService: ConfigService,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {
    this.memoryCurationService = new MemoryCurationService(
      memoryDomainService,
      configService,
      modelRequestService
    )
  }

  /**
   * 预热记忆系统。
   *
   * 会初始化 SQLite、打开向量库，并执行启动维护；维护失败只记录日志，不阻塞应用启动。
   */
  public async warmup(): Promise<void> {
    databaseManager.getInstance()
    await this.memoryVectors.warmup()

    try {
      const result = await this.memoryDomainService.runStartupMaintenance()
      if (result.archivedSessionMemories > 0 || result.failedArchives > 0) {
        log.info('memory startup maintenance completed', result)
      }
    } catch (error) {
      log.warn('memory startup maintenance failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  /** 关闭向量库和 SQLite。 */
  public close(): void {
    this.memoryVectors.close()
    databaseManager.close()
  }

  /** 新建或更新记忆。 */
  public async upsertMemory(input: MemoryUpsertInput): Promise<MemoryRecord> {
    const result = await this.memoryCurationService.upsertCuratedMemory(input, {
      curationSource: 'manual-or-ipc',
    })
    return result.primary
  }

  /** 将自动编码沉淀候选确认成正式会话记忆。 */
  public async approveMemoryCandidate(id: string): Promise<MemoryRecord> {
    const memory = await this.getMemory(id)
    if (!this.isCodingReviewCandidate(memory)) {
      throw new AppError('VALIDATION', '只能确认待审核的编码记忆候选。')
    }

    const approvedAt = Date.now()
    const approvedSessionTags = this.normalizeTags([
      ...memory.tags.filter((tag) => tag !== 'memory-candidate' && tag !== 'needs-review'),
      'verified-session',
      'review-approved',
    ])
    const approvedSessionTitle = this.buildApprovedCandidateTitle(memory.title)
    const approvedSessionSummary = this.buildApprovedCandidateSummary(memory.summary)
    const approvedSessionContent = this.buildApprovedCandidateContent(memory.content)
    const approvedSessionInput = {
      id: memory.id,
      kind: MemoryKinds.SESSION,
      title: approvedSessionTitle,
      summary: approvedSessionSummary,
      content: approvedSessionContent,
      source: 'agent:coding-session',
      tags: approvedSessionTags,
      metadata: buildMemoryTemplateMetadata({
        metadata: {
          ...memory.metadata,
          reviewState: 'approved',
          reviewedAt: approvedAt,
          approvedFromSource: memory.source,
        },
        kind: MemoryKinds.SESSION,
        title: approvedSessionTitle,
        content: approvedSessionContent,
        source: 'agent:coding-session',
        tags: approvedSessionTags,
        confidence: 0.92,
        evidence: [
          {
            type: 'memory-review',
            memoryId: memory.id,
            source: memory.source,
          },
        ],
      }),
    } satisfies MemoryUpsertInput

    await this.upsertApprovedCandidateScopeMemories(memory, approvedSessionInput, approvedAt)
    return this.memoryDomainService.upsertMemory(approvedSessionInput)
  }

  /**
   * 从一次聊天问答生成长期记忆。
   *
   * 优先用模型提炼 JSON 草稿；生成失败时使用 fallback 摘要，保证用户操作仍能成功。
   */
  public async createMemoryFromChatQa(
    input: MemoryCreateFromChatQaInput
  ): Promise<MemoryCreateFromChatQaResult> {
    const question = input.question.trim()
    const answer = input.answer.trim()

    if (!question) {
      throw new AppError('VALIDATION', '问题内容不能为空，无法生成问答记忆。')
    }

    if (!answer) {
      throw new AppError('VALIDATION', '回答内容不能为空，无法生成问答记忆。')
    }

    const trigger = input.trigger ?? 'manual'
    const allowSkip = trigger === 'model'
    const cheapSkipReason = allowSkip
      ? this.getCheapAutoMemorySkipReason(question, answer)
      : null
    if (cheapSkipReason) return {
        skipped: true,
        skipReason: cheapSkipReason,
      }

    const projectContext = this.resolveChatQaProjectContext(input)
    const draft = await this.generateChatQaMemoryDraft(question, answer, {
      allowSkip,
      projectContext,
    })
    if (!draft.shouldRemember) return {
        skipped: true,
        skipReason: draft.skipReason ?? '这轮对话没有稳定可复用的记忆。',
      }

    const normalizedConfidence = normalizeMemoryTemplateConfidence(draft.confidence, 0.82)
    if (allowSkip && normalizedConfidence < 0.65) return {
        skipped: true,
        skipReason: '模型判断这轮问答的长期复用价值不足，已跳过自动记忆。',
      }

    if (allowSkip && draft.sensitivity === MemoryTemplateSensitivityLevels.SECRET_CANDIDATE) return {
        skipped: true,
        skipReason: '这轮问答可能包含敏感凭据或未脱敏信息，已跳过自动记忆。',
      }

    const generatedAt = Date.now()
    // 工作约定(feedback)/外部资源指针(reference)是全局记忆，与项目正交：提升前先跳过项目相关性判定，
    // 否则这类内容会因为“与当前项目无关”被直接丢弃。
    const promotedKind = this.resolveChatQaPromotedKind(draft, normalizedConfidence)
    const projectRelevanceSkipReason =
      !promotedKind && allowSkip && projectContext
        ? this.getProjectRelevanceSkipReason(draft, projectContext)
        : null
    if (projectRelevanceSkipReason) return {
        skipped: true,
        skipReason: projectRelevanceSkipReason,
      }

    const target = await this.resolveChatQaMemoryTarget(input, generatedAt, promotedKind)
    const source = target.source
    const tags = this.normalizeTags([...target.tags, ...draft.tags])
    const content =
      target.kind === MemoryKinds.PROJECT
        ? this.mergeProjectChatQaMemoryContent(target.existingMemory?.content, draft.content)
        : draft.content
    const evidenceMessageIds = this.normalizeEvidenceMessageIds(input)
    const sessionLineage = this.buildChatQaSessionLineage(input, evidenceMessageIds)
    const memoryInput = {
      id: target.id,
      kind: target.kind,
      title: draft.title,
      summary: draft.summary,
      content,
      source,
      tags,
      metadata: buildMemoryTemplateMetadata({
        metadata: {
          ...(draft.metadataPatch ?? {}),
          ...target.metadata,
          ...(target.kind === MemoryKinds.PROJECT
            ? {
                projectRelevance: {
                  related: true,
                  reason: draft.projectRelevanceReason ?? '',
                  checkedAt: generatedAt,
                },
              }
            : {}),
          sourceKind: 'chat-qa-summary',
          sessionId: input.sessionId,
          sourceSessionId: input.sessionId,
          workspaceContextId: input.workspaceContextId?.trim() || undefined,
          sessionLineage,
          userMessageId: input.userMessageId,
          assistantMessageId: input.assistantMessageId,
          trigger,
          questionPreview: this.truncateText(question, 360),
          answerPreview: this.truncateText(answer, 360),
          generatedAt,
        },
        kind: target.kind,
        title: draft.title,
        content,
        source,
        tags,
        category: draft.memoryCategory,
        subtype: draft.memorySubtype,
        confidence: normalizedConfidence,
        sensitivity: draft.sensitivity,
        evidence: this.buildChatQaMemoryEvidence(
          input.sessionId,
          evidenceMessageIds,
          draft.metadataPatch?.evidence
        ),
        mergeKey: draft.metadataPatch?.mergeKey,
      }),
    } satisfies MemoryUpsertInput

    if (target.kind === MemoryKinds.PROJECT) return {
        memory: await this.memoryDomainService.upsertMemory(memoryInput),
      }

    const result = await this.memoryCurationService.upsertCuratedMemory(memoryInput, {
      allowSplit: false,
      curationSource: target.curationSource,
      useModelCuration: false,
      autoMerge: target.autoMerge,
    })

    return { memory: result.primary }
  }

  private resolveChatQaProjectContext(
    input: MemoryCreateFromChatQaInput
  ): Nullable<ChatQaProjectContext> {
    if ((input.targetKind ?? MemoryKinds.SESSION) !== MemoryKinds.PROJECT) return null

    const workspaceRoot = input.workspaceRoot?.trim() ?? ''
    if (workspaceRoot.isBlank) {
      throw new AppError('VALIDATION', '项目记忆写入需要当前项目工作区。')
    }

    return {
      workspaceRoot,
      projectName: basename(workspaceRoot) || workspaceRoot,
    }
  }

  /** 读取记忆。 */
  public async getMemory(id: string): Promise<MemoryRecord> {
    return this.memoryDomainService.getMemory(id)
  }

  /** 列出记忆。 */
  public async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.memoryDomainService.listMemories(options)
  }

  /** 搜索记忆。 */
  public async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
  ): Promise<MemorySearchResult[]> {
    return this.memoryDomainService.searchMemories(query, options)
  }

  /** 设置归档状态。 */
  public async setMemoryArchived(id: string, archived: boolean): Promise<MemoryRecord> {
    return this.memoryDomainService.setMemoryArchived(id, archived)
  }

  /** 删除记忆。 */
  public async deleteMemory(id: string): Promise<void> {
    return this.memoryDomainService.deleteMemory(id)
  }

  /** 删除某个 checkpoint 后产生的会话记忆。 */
  public async deleteMemoriesAfterCheckpoint(
    input: MemoryDeleteAfterCheckpointInput
  ): Promise<MemoryDeleteAfterCheckpointResult> {
    return this.memoryDomainService.deleteMemoriesAfterCheckpoint(input)
  }

  /** 获取诊断信息。 */
  public async getDiagnostics(): Promise<MemoryDiagnostics> {
    return this.memoryDomainService.getDiagnostics()
  }

  /** 重建记忆索引。 */
  public async reindexMemories(options: MemoryReindexOptions = {}): Promise<MemoryReindexResult> {
    return this.memoryDomainService.reindexMemories(options)
  }

  /** 优化向量库。 */
  public async optimizeVectorStore(): Promise<MemoryOptimizeResult> {
    return this.memoryDomainService.optimizeVectorStore()
  }

  /**
   * 自动记忆时把全局类内容从 project/session 提升到对应全局 kind：
   * 工作约定/协作纠正 → feedback；外部资源指针 → reference（feedback 优先）。
   */
  private resolveChatQaPromotedKind(
    draft: ChatQaMemoryDraft,
    confidence: number
  ): Nullable<MemoryKind> {
    if (confidence < GlobalAutoMemoryMinConfidence) return null
    if (draft.workingAgreement === true) return MemoryKinds.FEEDBACK
    if (draft.externalReference === true) return MemoryKinds.REFERENCE

    return null
  }

  private async resolveChatQaMemoryTarget(
    input: MemoryCreateFromChatQaInput,
    generatedAt: number,
    promotedKind: Nullable<MemoryKind> = null
  ): Promise<ChatQaMemoryTarget> {
    // feedback/reference 是全局记忆，不绑定工作区，直接走 session 同款的去重合并通道。
    if (promotedKind === MemoryKinds.FEEDBACK) return {
        kind: MemoryKinds.FEEDBACK,
        source: 'agent:feedback-memory',
        tags: ['chat', 'qa', 'feedback', 'correction'],
        metadata: {},
        existingMemory: null,
        curationSource: 'chat-qa-feedback',
        autoMerge: true,
      }
    if (promotedKind === MemoryKinds.REFERENCE) return {
        kind: MemoryKinds.REFERENCE,
        source: 'agent:reference-memory',
        tags: ['chat', 'qa', 'reference'],
        metadata: {},
        existingMemory: null,
        curationSource: 'chat-qa-reference',
        autoMerge: true,
      }

    const targetKind = input.targetKind ?? MemoryKinds.SESSION
    if (targetKind === MemoryKinds.PROJECT) {
      const workspaceRoot = input.workspaceRoot?.trim() ?? ''
      if (workspaceRoot.isBlank) {
        throw new AppError('VALIDATION', '项目记忆写入需要当前项目工作区。')
      }

      const projectId = this.getProjectMemoryId(workspaceRoot)
      const existingMemory = await this.getMemoryOrNull(projectId)
      if (existingMemory && existingMemory.kind !== MemoryKinds.PROJECT) {
        throw new AppError('VALIDATION', '当前项目记忆 ID 已被非项目记忆占用。')
      }

      const projectName = basename(workspaceRoot) || workspaceRoot
      return {
        id: projectId,
        kind: MemoryKinds.PROJECT,
        source: 'agent:project-memory',
        tags: [
          ...(existingMemory?.tags ?? []),
          'chat',
          'qa',
          'chat-qa-summary',
          'project-memory',
          projectName,
        ],
        metadata: {
          ...(existingMemory?.metadata ?? {}),
          workspaceRoot,
          projectName,
          projectAutoMemory: {
            schemaVersion: 1,
            strategy: 'workspace-root-direct-upsert',
            autoMerge: 'deferred',
            updatedAt: generatedAt,
          },
        },
        existingMemory,
        curationSource: 'chat-qa-project-summary',
        autoMerge: false,
      }
    }

    if (targetKind !== MemoryKinds.SESSION) {
      throw new AppError('VALIDATION', '聊天问答记忆只支持写入 session 或 project。')
    }

    return {
      kind: MemoryKinds.SESSION,
      source: `chat:${input.sessionId.trim() || 'unknown'}`,
      tags: ['chat', 'qa', 'chat-qa-summary'],
      metadata: {},
      existingMemory: null,
      curationSource: 'chat-qa-summary',
      autoMerge: true,
    }
  }

  private mergeProjectChatQaMemoryContent(
    existingContent: LooseOptional<string>,
    incomingContent: string
  ): string {
    const incoming = incomingContent.trim()
    const latestUpdate = ['自动项目记忆更新', incoming].filter((line) => !line.isBlank).join('\n')
    const existing = existingContent?.trim() ?? ''
    if (existing.isBlank) return latestUpdate
    if (!incoming.isBlank && existing.includes(incoming)) return existing

    const merged = [existing, latestUpdate].filter((part) => !part.isBlank).join('\n\n')
    if (merged.length <= ProjectChatQaMemoryContentMaxChars) return merged

    return [
      this.truncateText(existing, ProjectChatQaMemoryPreservedContentMaxChars),
      this.truncateText(latestUpdate, ProjectChatQaMemoryLatestUpdateMaxChars),
    ]
      .filter((part) => !part.isBlank)
      .join('\n\n')
  }

  private getProjectRelevanceSkipReason(
    draft: ChatQaMemoryDraft,
    projectContext: ChatQaProjectContext
  ): Nullable<string> {
    if (draft.projectRelevant === true) return null

    return (
      draft.projectRelevanceReason?.trim() ||
      `模型未确认这轮内容与当前项目 ${projectContext.projectName} 有关，已跳过项目记忆。`
    )
  }

  /** 使用模型生成聊天问答或自动记忆窗口草稿，失败时回退本地摘要。 */
  private async generateChatQaMemoryDraft(
    question: string,
    answer: string,
    options: { allowSkip: boolean; projectContext?: Nullable<ChatQaProjectContext> }
  ): Promise<ChatQaMemoryDraft> {
    const timers = new TimerScope({ name: 'MemoryService.chatQaDraft' })
    try {
      const draft = await timers.withTimeout(
        this.chatQaMemoryDraftTimeoutMs,
        async (abortSignal) => {
          const chatConfig = this.configService.chatConfig
          const systemConfig = this.configService.systemConfig
          const runtime = await resolveAuxiliaryModelRuntime({
            taskId: 'memoryChatDraft',
            chatConfig,
            systemConfig,
            modelResolver: this.modelResolver,
          })

          return this.generateChatQaMemoryDraftObject({
            model: runtime.provider(runtime.model, runtime.modelRequestOptions),
            modelRequestOptions: runtime.modelRequestOptions,
            prompt: this.buildChatQaSummaryPrompt(
              question,
              answer,
              options.allowSkip,
              options.projectContext
            ),
            abortSignal,
          })
        },
        { timeoutMessage: '聊天问答记忆草稿模型调用超时。' }
      )

      return this.normalizeChatQaMemoryDraft(draft, question, answer, options.allowSkip)
    } catch (error) {
      const logContext = {
        error: AppError.getMessage(error),
      }
      if (options.allowSkip) {
        log.debug('failed to generate automatic chat QA memory draft; skipping auto memory', logContext)
        return this.buildSkippedChatQaMemoryDraft('自动记忆判断失败，已跳过本轮写入。')
      }
      log.warn('failed to generate chat QA memory draft; using fallback', logContext)
      return this.buildFallbackChatQaMemoryDraft(question, answer)
    } finally {
      timers.dispose()
    }
  }

  private getCheapAutoMemorySkipReason(
    question: string,
    answer: string
  ): Nullable<string> {
    const safetyAnalysis = analyzeAutoMemorySafety(question, answer)
    switch (safetyAnalysis.skipReason) {
      case 'explicit-no-memory':
        return '用户明确要求不要自动记忆，已跳过本轮写入。'
      case 'sensitive-secret':
        return '这轮问答包含疑似凭据或敏感令牌，已跳过自动记忆。'
      default:
        break
    }

    return null
  }

  private normalizeEvidenceMessageIds(input: MemoryCreateFromChatQaInput): string[] {
    const sourceMessageIds = input.sourceMessageIds
      ?.map((messageId) => messageId.trim())
      .filter((messageId) => !messageId.isBlank)

    if (sourceMessageIds && !sourceMessageIds.isEmpty) return [...new Set(sourceMessageIds)]

    return [input.userMessageId, input.assistantMessageId]
      .map((messageId) => messageId.trim())
      .filter((messageId) => !messageId.isBlank)
  }

  private buildChatQaSessionLineage(
    input: MemoryCreateFromChatQaInput,
    sourceMessageIds: string[]
  ): JsonObject {
    const lineage = input.sessionLineage
    const sessionId = lineage?.sessionId?.trim() || input.sessionId.trim()
    const branchId = normalizeSessionLineageId(lineage?.activeBranchId)
    const visibleBranchIds = normalizeSessionLineageIdList(lineage?.visibleBranchIds)
    const activeCheckpointId = normalizeSessionLineageId(lineage?.activeCheckpointId)
    const cutoffTimestamp = numberOrNull(lineage?.cutoffTimestamp)

    return {
      schemaVersion: 1,
      sessionId,
      branchId: branchId || undefined,
      visibleBranchIds,
      activeCheckpointId: activeCheckpointId || undefined,
      cutoffTimestamp: toOptional(cutoffTimestamp),
      sourceMessageIds,
    } satisfies JsonObject
  }

  private buildChatQaMemoryEvidence(
    sessionId: string,
    messageIds: string[],
    modelEvidence: unknown
  ): JsonObject[] {
    const authoritativeEvidence: JsonObject = {
      type: 'chat-message',
      sessionId,
      messageIds,
    }
    const modelEvidenceItems = isArray(modelEvidence)
      ? modelEvidence
          .filter((item): item is JsonObject => isRecord(item))
          .filter((item) => item['type'] !== 'chat-message')
      : []

    return [authoritativeEvidence, ...modelEvidenceItems].slice(0, 8)
  }

  /** 调用模型生成结构化 JSON 草稿。 */
  private async generateChatQaMemoryDraftObject(args: {
    model: ModelRequestLanguageModel
    modelRequestOptions?: ModelRequestOptions
    prompt: string
    abortSignal: AbortSignal
  }): Promise<Record<string, unknown>> {
    return this.modelRequestService.createChatQaMemoryDraft<Record<string, unknown>>({
      model: args.model,
      prompt: args.prompt,
      schema: ChatQaMemoryDraftOutputSchema,
      schemaName: 'chat_qa_memory_draft',
      schemaDescription:
        'A structured long-term memory draft extracted from a chat QA turn or multi-turn automatic memory window.',
      maxRetries: AiSdkMaxRetries,
      modelRequestOptions: args.modelRequestOptions,
      abortSignal: args.abortSignal,
      mapOutput: (output) => output as Record<string, unknown>,
    })
  }

  /** 构造问答记忆提炼提示词。 */
  private buildChatQaSummaryPrompt(
    question: string,
    answer: string,
    allowSkip: boolean,
    projectContext?: Nullable<ChatQaProjectContext>
  ): string {
    return [
      allowSkip
        ? '请先判断下面这段聊天问答或连续多轮对话窗口是否值得写入长期记忆；只有稳定、可复用的信息才写入。'
        : '请为下面这段聊天问答或连续多轮对话窗口生成一条记忆。',
      '',
      '成熟记忆系统通常把内容分为 semantic（事实/偏好/关系）、episodic（有结果的经历/会话）、procedural（规则/流程/操作方式）。请按这个口径判断，而不是只看是否修改了文件；会议、写作、研究、产品、业务、个人偏好和项目任务都可能有价值。',
      '',
      'JSON 字段要求：',
      allowSkip
        ? '- shouldRemember：boolean；只有包含稳定偏好/身份、任务或项目决策、可复用步骤、长期约束、纠错结论、验证结果、明确知识或未来会改变助手行为的信息时才为 true。寒暄、泛泛确认、一次性状态、没有结论的临时排查、低价值重复内容必须为 false。'
        : '- shouldRemember：固定为 true。',
      '- skipReason：shouldRemember 为 false 时用一句话说明原因。',
      '- title：不超过 40 个汉字或 80 个英文字符，说明这条记忆的主题。',
      '- summary：一句话摘要，不超过 120 字符。',
      '- content：2-5 条结构化要点，优先包含“结论 / 使用场景 / 边界 / 失效条件”，能直接帮助以后复用，不要复制整段原回答。',
      '- tags：2-5 个短标签，使用小写短横线或简短中文。',
      '- memoryCategory：semantic、episodic、procedural 三选一；事实/偏好用 semantic，经历/会话用 episodic，规则/步骤用 procedural。',
      '- memorySubtype：preference、stable_fact、project_decision、task_state、procedure、correction、entity_profile、qa_summary、coding_session 之一。',
      '- confidence：0 到 1，表示稳定性、可复用性和来源明确性。',
      '- sensitivity：public、internal、personal、secret_candidate 之一；含密钥/凭据迹象时必须 secret_candidate，并移除敏感原文。',
      projectContext
        ? '- projectRelevant：boolean；只有内容明确属于当前项目工作区时才为 true。'
        : '- projectRelevant：可省略。',
      projectContext
        ? '- projectRelevanceReason：一句话说明内容为什么属于或不属于当前项目。'
        : '- projectRelevanceReason：可省略。',
      '- workingAgreement：boolean；仅当这条是关于「助手以后该怎么工作/协作」的持久指令或纠正时为 true（例如“别再总结 diff”“一律用 bun 不用 npm”“提交前先跑测试”）。这类是跨项目的全局行为约定；项目事实、一次性任务、具体代码结论一律为 false。',
      '- externalReference：boolean；仅当这条主要是指向某个外部资源的入口指针时为 true（例如某个 dashboard / ticket / 文档 / 仓库的 URL 或位置）。它是“去哪里找”的索引而非事实本身；与 workingAgreement 互斥，二者只能一个为 true。',
      '- metadataPatch：可选对象，只放 evidence、mergeKey、expiresAt、reviewAfter 等追溯/生命周期字段，不要放大段原文。',
      '',
      projectContext
        ? [
            '当前项目工作区：',
            `- workspaceRoot：${projectContext.workspaceRoot}`,
            `- projectName：${projectContext.projectName}`,
            '',
            '项目记忆相关性要求：',
            '- 这次输出会写入当前项目记忆，必须先判断内容是否明确属于当前项目。',
            '- 只有涉及当前项目的代码、架构、文档、配置、验证结果、任务状态、项目决策、或用户对本项目的偏好/约束时，projectRelevant 才能为 true。',
            '- 讨论其它项目、跨项目泛泛偏好、寒暄、一次性上下文、或无法确认与当前项目有关时，projectRelevant 必须为 false；自动触发时 shouldRemember 也应为 false。',
            '',
          ].join('\n')
        : '',
      '返回格式：{"shouldRemember":true,"skipReason":"","title":"...","summary":"...","content":"...","tags":["..."],"memoryCategory":"semantic","memorySubtype":"qa_summary","confidence":0.82,"sensitivity":"internal","projectRelevant":true,"projectRelevanceReason":"...","workingAgreement":false,"externalReference":false,"metadataPatch":{"evidence":[{"type":"chat-message"}],"mergeKey":"..."}}',
      '',
      '用户消息或窗口用户侧内容：',
      this.truncateText(question, ChatQaSummaryMaxQuestionChars),
      '',
      '助手回答或窗口助手侧内容：',
      this.truncateText(answer, ChatQaSummaryMaxAnswerChars),
    ].join('\n')
  }

  /** 归一化模型返回的 JSON 草稿，并用 fallback 补齐缺失字段。 */
  private normalizeChatQaMemoryDraft(
    parsed: Record<string, unknown>,
    question: string,
    answer: string,
    allowSkip: boolean
  ): ChatQaMemoryDraft {
    if (allowSkip && isFalse(parsed.shouldRemember)) return this.buildSkippedChatQaMemoryDraft(
        this.normalizeGeneratedText(parsed.skipReason, '这轮对话没有稳定可复用的记忆。', 180)
      )

    const fallback = this.buildFallbackChatQaMemoryDraft(question, answer)
    const title = this.normalizeGeneratedText(parsed.title, fallback.title, 80)
    const summary = this.normalizeGeneratedText(parsed.summary, fallback.summary, 180)
    const content = this.normalizeGeneratedText(parsed.content, fallback.content, 1_600)
    const metadataPatch = this.normalizeJsonObject(parsed.metadataPatch)
    const projectRelevanceReason = this.normalizeGeneratedText(
      parsed.projectRelevanceReason,
      '',
      180
    )
    const tags = isArray(parsed.tags)
      ? parsed.tags
          .filter((tag: unknown): tag is string => isString(tag))
          .map((tag) => this.normalizeTag(tag))
          .filter((tag) => !!tag)
          .slice(0, 5)
      : fallback.tags

    return {
      shouldRemember: true,
      title,
      summary,
      content,
      tags: !tags.isEmpty ? tags : fallback.tags,
      memoryCategory: normalizeMemoryTemplateCategory(
        parsed.memoryCategory,
        fallback.memoryCategory ?? MemoryTemplateCategories.SEMANTIC
      ),
      memorySubtype: normalizeMemoryTemplateSubtype(
        parsed.memorySubtype,
        fallback.memorySubtype ?? MemoryTemplateSubtypes.QA_SUMMARY
      ),
      confidence: this.normalizeGeneratedConfidence(parsed.confidence, fallback.confidence ?? 0.72),
      sensitivity: normalizeMemoryTemplateSensitivity(
        parsed.sensitivity,
        fallback.sensitivity ?? MemoryTemplateSensitivityLevels.INTERNAL
      ),
      projectRelevant: isBoolean(parsed.projectRelevant) ? parsed.projectRelevant : undefined,
      projectRelevanceReason: projectRelevanceReason || undefined,
      workingAgreement: isBoolean(parsed.workingAgreement) ? parsed.workingAgreement : undefined,
      externalReference: isBoolean(parsed.externalReference) ? parsed.externalReference : undefined,
      metadataPatch,
    }
  }

  /** 本地 fallback 问答记忆草稿。 */
  private buildFallbackChatQaMemoryDraft(question: string, answer: string): ChatQaMemoryDraft {
    const questionPreview = this.truncateText(this.firstTextLine(question), 72)
    const answerSummary = this.summarizeText(answer, 180)

    return {
      shouldRemember: true,
      title: `问答：${questionPreview || '对话摘要'}`,
      summary: answerSummary,
      content: [`问题：${this.truncateText(question, 360)}`, `回答摘要：${answerSummary}`].join(
        '\n'
      ),
      tags: ['chat-qa'],
      memoryCategory: MemoryTemplateCategories.SEMANTIC,
      memorySubtype: MemoryTemplateSubtypes.QA_SUMMARY,
      confidence: 0.72,
      sensitivity: MemoryTemplateSensitivityLevels.INTERNAL,
      metadataPatch: {},
    }
  }

  /** 自动记忆判定为跳过时的草稿。 */
  private buildSkippedChatQaMemoryDraft(skipReason: string): ChatQaMemoryDraft {
    return {
      shouldRemember: false,
      skipReason: skipReason.trim() || '这轮对话没有稳定可复用的记忆。',
      title: '',
      summary: '',
      content: '',
      tags: [],
      metadataPatch: {},
    }
  }

  /** 清洗模型生成文本字段。 */
  private normalizeGeneratedText(value: unknown, fallback: string, maxLength: number): string {
    const text = trimmedStringOrEmpty(value)
    return this.truncateText(text || fallback, maxLength)
  }

  private normalizeGeneratedConfidence(value: unknown, fallback: number): number {
    const numericValue = isNumber(value)
      ? value
      : isString(value)
        ? Number.parseFloat(value)
        : Number.NaN
    if (!Number.isFinite(numericValue) || numericValue < 0 || numericValue > 1) return fallback

    return normalizeMemoryTemplateConfidence(numericValue, fallback)
  }

  private normalizeJsonObject(value: unknown): JsonObject {
    return isRecord(value) ? value : {}
  }

  /** 取回答首句或前一段作为 fallback 摘要。 */
  private summarizeText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) return '这次问答没有可提取的回答摘要。'

    const sentenceEnd = normalized.search(/[。！？.!?](\s|$)/)
    const sentence =
      sentenceEnd >= 0 ? normalized.slice(0, sentenceEnd + 1) : normalized.slice(0, maxLength)

    return this.truncateText(sentence, maxLength)
  }

  /** 获取第一行非空文本。 */
  private firstTextLine(value: string): string {
    return (
      value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => !!line) ?? ''
    )
  }

  /** 标签清洗去重。 */
  private normalizeTags(tags: string[]): string[] {
    const normalized: string[] = []
    const seen = new Set<string>()

    tags.forEach((tag) => {
      const nextTag = this.normalizeTag(tag)
      if (!nextTag || seen.has(nextTag)) return

      seen.add(nextTag)
      normalized.push(nextTag)
    })

    return normalized
  }

  /** 单个标签归一化。 */
  private normalizeTag(tag: string): string {
    return tag
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[，,]+/g, '')
      .slice(0, 40)
  }

  /** 截断文本，超长时用省略号结尾。 */
  private truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) return value

    return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
  }

  private isCodingReviewCandidate(memory: MemoryRecord): boolean {
    return (
      memory.kind === MemoryKinds.SESSION &&
      memory.source === 'agent:coding-memory-candidate' &&
      memory.metadata.reviewState === 'needs_review'
    )
  }

  private buildApprovedCandidateTitle(title: string): string {
    const normalized = title.replace(/^待确认[:：]\s*/, '').trim()
    return this.truncateText(`编码：${normalized || title}`, 96)
  }

  private buildApprovedCandidateSummary(summary: string): string {
    const normalized = summary
      .replace(/^待确认的编码沉淀/, '已确认的编码沉淀')
      .replace(/^待确认/, '已确认')
      .trim()
    return this.truncateText(normalized || '已确认的编码记忆', 220)
  }

  private buildApprovedCandidateContent(content: string): string {
    return content
      .replace('候选状态\nneeds_review', '确认状态\napproved')
      .replace(
        '处理建议\n确认准确后再提升为正式项目/任务/会话记忆；如果不准确，可以删除该候选。',
        ''
      )
      .trim()
  }

  private async upsertApprovedCandidateScopeMemories(
    candidate: MemoryRecord,
    approvedSessionInput: MemoryUpsertInput,
    approvedAt: number
  ): Promise<void> {
    const snapshot = this.buildApprovedCodingCandidateSnapshot(
      candidate,
      approvedSessionInput,
      approvedAt
    )
    if (!snapshot?.workspaceRoot) return

    const projectId = this.getProjectMemoryId(snapshot.workspaceRoot)
    const existingProjectMemory = await this.getMemoryOrNull(projectId)
    await this.memoryDomainService.upsertMemory(
      this.buildApprovedProjectMemory(snapshot, existingProjectMemory)
    )

    if (!snapshot.promoteTargets.includes('task') || !snapshot.taskKey) return

    const taskId = this.getTaskMemoryId(snapshot.workspaceRoot, snapshot.taskKey)
    const existingTaskMemory = await this.getMemoryOrNull(taskId)
    await this.memoryDomainService.upsertMemory(
      this.buildApprovedTaskMemory(snapshot, existingTaskMemory)
    )
  }

  private buildApprovedCodingCandidateSnapshot(
    candidate: MemoryRecord,
    approvedSessionInput: MemoryUpsertInput,
    approvedAt: number
  ): Nullable<ApprovedCodingCandidateSnapshot> {
    const workspaceRoot = this.readStringMetadata(candidate, 'workspaceRoot')
    if (!workspaceRoot) return null

    const task =
      this.readStringMetadata(candidate, 'task') ||
      this.readContentSection(candidate.content, '任务') ||
      candidate.title
        .replace(/^待确认[:：]\s*/, '')
        .replace(/^编码[:：]\s*/, '')
        .trim() ||
      '已确认的编码会话'
    const taskKey = this.readStringMetadata(candidate, 'taskKey') || this.normalizeTaskKey(task)
    const changedPaths = this.readStringArrayMetadata(candidate, 'changedPaths')
    const structuralPaths = this.readStringArrayMetadata(candidate, 'structuralPaths')
    const verificationNotes = this.readStringArrayMetadata(candidate, 'verificationNotes')
    const suggestedToolFlow = this.readStringArrayMetadata(candidate, 'suggestedToolFlow')
    const symbolHints = this.readStringArrayMetadata(candidate, 'symbolHints')
    const assistantOutcome =
      this.readContentSection(candidate.content, '结果') || approvedSessionInput.summary || ''
    const verificationPreview = verificationNotes[0] ?? '人工确认通过'
    const changedPathPreview = changedPaths.slice(0, 3).join(', ') || '未记录路径'
    const promoteTargets = this.readStringArrayMetadata(candidate, 'promoteTargets')

    return {
      approvedAt,
      sessionId: approvedSessionInput.id ?? candidate.id,
      workspaceRoot,
      projectName: basename(workspaceRoot) || workspaceRoot,
      task,
      taskKey,
      promoteTargets: promoteTargets.length ? promoteTargets : ['session', 'project'],
      changedPaths,
      structuralPaths,
      verificationNotes,
      verificationCommands: this.extractVerificationCommands(verificationNotes),
      symbolHints,
      suggestedToolFlow,
      assistantOutcome,
      recentEntry: this.truncateText(
        `${task} | 文件：${changedPathPreview} | ${verificationPreview}`,
        220
      ),
    }
  }

  private buildApprovedProjectMemory(
    snapshot: ApprovedCodingCandidateSnapshot,
    existingMemory: Nullable<MemoryRecord>
  ): MemoryUpsertInput {
    const {
      recentSessions,
      focusPaths,
      structuralPaths,
      verificationCommands,
      preferredToolFlow,
      symbolHints,
      outcomeHighlights,
      approvedSessionIds,
    } = this.buildApprovedCodingSharedFields(snapshot, existingMemory)
    const title = this.truncateText(`项目：${snapshot.projectName}`, 96)
    const content = [
      `工作区\n${snapshot.workspaceRoot}`,
      `最近已确认的编码会话\n${recentSessions.map((entry) => `- ${entry}`).join('\n')}`,
      !focusPaths.isEmpty
        ? `高频关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}`
        : null,
      !verificationCommands.isEmpty
        ? `偏好的验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
        : null,
      !preferredToolFlow.isEmpty
        ? `偏好的工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
        : null,
      !symbolHints.isEmpty
        ? `记住的符号\n${symbolHints.map((symbol) => `- ${symbol}`).join('\n')}`
        : null,
      snapshot.assistantOutcome
        ? `最新结果\n${this.truncateText(snapshot.assistantOutcome, 400)}`
        : null,
    ]
      .filter((part): part is string => !!part)
      .join('\n\n')
    const tags = this.normalizeTags(['coding', 'project-memory', snapshot.projectName])

    return {
      id: this.getProjectMemoryId(snapshot.workspaceRoot),
      kind: MemoryKinds.PROJECT,
      title,
      summary: this.truncateText(`最近已确认的编码工作：${snapshot.task}`, 220),
      content,
      source: 'agent:project-memory',
      tags,
      metadata: buildMemoryTemplateMetadata({
        metadata: {
          ...(existingMemory?.metadata ?? {}),
          workspaceRoot: snapshot.workspaceRoot,
          projectName: snapshot.projectName,
          lastTask: snapshot.task,
          lastChangedPaths: snapshot.changedPaths,
          verificationNotes: snapshot.verificationNotes,
          recentSessions,
          focusPaths,
          structuralPaths,
          verificationCommands,
          preferredToolFlow,
          symbolHints,
          outcomeHighlights,
          approvedSessionIds,
          lastApprovedAt: snapshot.approvedAt,
        },
        kind: MemoryKinds.PROJECT,
        title,
        content,
        source: 'agent:project-memory',
        tags,
        confidence: 0.9,
        evidence: [
          {
            type: 'approved-coding-session',
            sessionId: snapshot.sessionId,
            workspaceRoot: snapshot.workspaceRoot,
          },
        ],
      }),
    }
  }

  private buildApprovedTaskMemory(
    snapshot: ApprovedCodingCandidateSnapshot,
    existingMemory: Nullable<MemoryRecord>
  ): MemoryUpsertInput {
    const {
      recentSessions,
      focusPaths,
      structuralPaths,
      verificationCommands,
      preferredToolFlow,
      symbolHints,
      outcomeHighlights,
      approvedSessionIds,
    } = this.buildApprovedCodingSharedFields(snapshot, existingMemory)
    const title = this.truncateText(`任务：${snapshot.task}`, 96)
    const content = [
      `任务\n${snapshot.task}`,
      `最近已确认的实现路径\n${recentSessions.map((entry) => `- ${entry}`).join('\n')}`,
      !snapshot.changedPaths.isEmpty ? `最新变更路径\n${snapshot.changedPaths.join('\n')}` : null,
      !focusPaths.isEmpty
        ? `任务关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}`
        : null,
      !verificationCommands.isEmpty
        ? `任务验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
        : null,
      !preferredToolFlow.isEmpty
        ? `任务偏好工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
        : null,
      !symbolHints.isEmpty
        ? `任务符号\n${symbolHints.map((symbol) => `- ${symbol}`).join('\n')}`
        : null,
      !snapshot.verificationNotes.isEmpty
        ? `验证记录\n${snapshot.verificationNotes.join('\n')}`
        : null,
      snapshot.assistantOutcome
        ? `最新结果\n${this.truncateText(snapshot.assistantOutcome, 400)}`
        : null,
    ]
      .filter((part): part is string => !!part)
      .join('\n\n')
    const tags = this.normalizeTags(['coding', 'task-memory'])

    return {
      id: this.getTaskMemoryId(snapshot.workspaceRoot, snapshot.taskKey),
      kind: MemoryKinds.TASK,
      title,
      summary: this.truncateText(`已确认的实现路径：${snapshot.task}`, 220),
      content,
      source: 'agent:task-memory',
      tags,
      metadata: buildMemoryTemplateMetadata({
        metadata: {
          ...(existingMemory?.metadata ?? {}),
          workspaceRoot: snapshot.workspaceRoot,
          taskKey: snapshot.taskKey,
          task: snapshot.task,
          lastChangedPaths: snapshot.changedPaths,
          verificationNotes: snapshot.verificationNotes,
          recentSessions,
          focusPaths,
          structuralPaths,
          verificationCommands,
          preferredToolFlow,
          symbolHints,
          outcomeHighlights,
          approvedSessionIds,
          lastApprovedAt: snapshot.approvedAt,
        },
        kind: MemoryKinds.TASK,
        title,
        content,
        source: 'agent:task-memory',
        tags,
        confidence: 0.9,
        evidence: [
          {
            type: 'approved-coding-session',
            sessionId: snapshot.sessionId,
            workspaceRoot: snapshot.workspaceRoot,
            taskKey: snapshot.taskKey,
          },
        ],
      }),
    }
  }

  private buildApprovedCodingSharedFields(
    snapshot: ApprovedCodingCandidateSnapshot,
    existingMemory: Nullable<MemoryRecord>
  ): ApprovedCodingSharedFields {
    return {
      recentSessions: this.mergeRecentEntries(existingMemory, snapshot.recentEntry),
      focusPaths: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'focusPaths'),
        [...snapshot.changedPaths, ...snapshot.structuralPaths],
        ApprovedCodingPathLimit
      ),
      structuralPaths: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'structuralPaths'),
        snapshot.structuralPaths,
        ApprovedCodingPathLimit
      ),
      verificationCommands: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'verificationCommands'),
        snapshot.verificationCommands,
        ApprovedCodingCommandLimit
      ),
      preferredToolFlow: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'preferredToolFlow'),
        snapshot.suggestedToolFlow,
        6
      ),
      symbolHints: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'symbolHints'),
        snapshot.symbolHints,
        ApprovedCodingSymbolLimit
      ),
      outcomeHighlights: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'outcomeHighlights'),
        snapshot.assistantOutcome ? [this.truncateText(snapshot.assistantOutcome, 400)] : [],
        ApprovedCodingOutcomeLimit
      ),
      approvedSessionIds: this.mergeStringValues(
        this.readStringArrayMetadata(existingMemory, 'approvedSessionIds'),
        [snapshot.sessionId],
        ApprovedCodingRecentSessionLimit
      ),
    }
  }

  private async getMemoryOrNull(id: string): Promise<Nullable<MemoryRecord>> {
    try {
      return await this.memoryDomainService.getMemory(id)
    } catch (error) {
      const code = AppError.from(error).code
      return code === 'NOT_FOUND'
        ? null
        : ((): never => {
            throw error
          })()
    }
  }

  private readStringMetadata(memory: MemoryRecord, key: string): string {
    const value = memory.metadata[key]
    return trimmedStringOrEmpty(value)
  }

  private readStringArrayMetadata(memory: Nullable<MemoryRecord>, key: string): string[] {
    const value = memory?.metadata?.[key]
    if (!isArray(value)) return []

    return value.filter((entry): entry is string => isNonBlankString(entry))
  }

  private readContentSection(content: string, label: string): string {
    const lines = content.split(/\r?\n/)
    const startIndex = lines.findIndex((line) => line.trim() === label)
    if (startIndex < 0) return ''

    const sectionLines: string[] = []
    for (let index = startIndex + 1; index < lines.length; index += 1) {
      const line = lines[index]?.trimEnd() ?? ''
      const nextLine = lines[index + 1]?.trim() ?? ''
      if (!line && nextLine && !nextLine.startsWith('-')) {
        break
      }

      sectionLines.push(line)
    }

    return sectionLines.join('\n').trim()
  }

  private mergeRecentEntries(
    existingMemory: Nullable<MemoryRecord>,
    latestEntry: string
  ): string[] {
    return this.mergeStringValues(
      this.readStringArrayMetadata(existingMemory, 'recentSessions'),
      [latestEntry],
      ApprovedCodingRecentSessionLimit
    )
  }

  private mergeStringValues(existing: string[], next: string[], limit: number): string[] {
    return [...next, ...existing.filter((value) => !next.includes(value))]
      .map((value) => value.trim())
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .slice(0, limit)
  }

  private extractVerificationCommands(verificationNotes: string[]): string[] {
    return verificationNotes
      .map((note) => {
        const separatorIndex = note.indexOf(' ')
        return separatorIndex >= 0 ? note.slice(separatorIndex + 1).trim() : ''
      })
      .filter((command, index, commands) => command && commands.indexOf(command) === index)
  }

  private getProjectMemoryId(workspaceRoot: string): string {
    return `project:${this.hashKey(workspaceRoot)}`
  }

  private getTaskMemoryId(workspaceRoot: string, taskKey: string): string {
    return `task:${this.hashKey(`${workspaceRoot}\n${this.normalizeTaskKey(taskKey)}`)}`
  }

  private normalizeTaskKey(task: string): string {
    return task.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  private hashKey(value: string): string {
    return createHash('sha1').update(value).digest('hex')
  }
}
export { MemoryService }
