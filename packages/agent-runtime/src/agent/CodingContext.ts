import type { ModelMessage } from 'ai'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentDeveloperContext,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  WorkspaceGitFileStatusEntry,
  WorkspaceVerificationPlan,
} from '@velaros/core/types'

import type { CodingSessionMemoryCandidate } from './memory'
import { type AgentMemoryHelper } from './memory'

interface CodingContextSignals {
  /** 当前工作区根路径。 */
  workspaceRoot: string
  /** 项目级记忆。 */
  projectMemory: Nullable<MemoryRecord>
  /** 任务级记忆。 */
  taskMemory: Nullable<MemoryRecord>
  /** 当前消息中明确提到或已打开的路径。 */
  currentPaths: string[]
  /** 从用户任务中推断出的路径提示。 */
  taskPathHints: string[]
  /** 从项目结构中推断的重要路径。 */
  structuralPaths: string[]
  /** 符号名、函数名、类名等提示。 */
  symbolHints: string[]
  /** 近期相关会话记忆。 */
  recentSessions: MemorySearchResult[]
  /** 普通知识检索结果。 */
  knowledgeHits: KnowledgeSearchResult[]
  /** 代码知识检索结果。 */
  codeKnowledgeHits: KnowledgeSearchResult[]
  /** 建议验证计划。 */
  verificationPlan: Nullable<WorkspaceVerificationPlan>
}

type CodingContextMemoryMode = 'auto' | 'off' | 'scoped' | 'standard' | 'deep'

interface CodingContextCollectOptions {
  /** auto 会按任务特征决定是否做深度记忆/知识召回。 */
  memoryMode?: CodingContextMemoryMode
  /** 本轮步数预算；短任务默认收窄召回范围。 */
  maxSteps?: LooseOptional<number>
  /** 调用来源，用于识别内部工作台探针/短任务。 */
  developerContext?: LooseOptional<AgentDeveloperContext>
}

type ResolvedCodingContextMemoryMode = Exclude<CodingContextMemoryMode, 'auto'>

interface CodingContextCollectionPolicy {
  memoryMode: ResolvedCodingContextMemoryMode
  reason: string
  recallBudget: CodingContextRecallBudget
  projectMemory: boolean
  taskMemory: boolean
  structuralPaths: boolean
  sessionMemory: boolean
  knowledge: boolean
  codeKnowledge: boolean
  verificationPlan: boolean
}

interface CodingContextRecallBudget {
  sessionSearchLimit: number
  sessionReturnLimit: number
  sessionMinScore: number
  knowledgeSearchLimit: number
  knowledgeReturnLimit: number
  codeKnowledgeSearchLimit: number
  codeKnowledgeReturnLimit: number
}

interface CodingContextMemoryDomain {
  getMemory(id: string): Promise<MemoryRecord>
  searchMemories(query: string, options: MemorySearchOptions): Promise<MemorySearchResult[]>
  upsertMemory(input: MemoryUpsertInput): Promise<unknown>
}

interface CodingContextKnowledgeDomain {
  searchKnowledge(query: string, options: KnowledgeSearchOptions): Promise<KnowledgeSearchResult[]>
}

interface CodingContextWorkspaceDomain {
  getRootPath(): string
  listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]>
  getKernel(): Promise<{
    search(input: { query: string; maxResults: number }): Promise<{
      hits: Array<{ path: string }>
    }>
  }>
  suggestVerification(input: {
    changedPaths: string[]
    goal: 'quick'
  }): Promise<WorkspaceVerificationPlan>
}

interface CodingContextMemoryCandidateSource {
  getMemoryCandidate(): CodingSessionMemoryCandidate
}

interface PersistCodingMemoriesArgs {
  initialMessages: ModelMessage[]
  history: ModelMessage[]
  codingSession: CodingContextMemoryCandidateSource
  codingSignals: Nullable<CodingContextSignals>
}

/**
 * CodingContextCoordinator — 代码任务的“上下文采集 + 记忆持久化”协调器。
 *
 * collectSignals：在每轮 prompt 构建之前并行拉取多源信号
 *  - 项目/任务级记忆（MemoryDomain）
 *  - 当前已改文件（WorkspaceDomainService.listChangedFiles）
 *  - 基于符号 hint 的结构性路径（kernel search）
 *  - 普通 / 代码两类 KnowledgeSearchResult
 *  - 建议的 verification plan
 * 任一子查询失败都不会中断主流程，只会让对应字段降级为空数组/null。
 *
 * persistCodingMemories：在 turn 收尾后，由 memoryHelper 决定是否持久化
 *  项目 / 任务 / 会话三个层级的正式记忆；低置信内容会先落成待确认候选。
 *  具体合并/排序由 metadata helper 处理。
 *
 * 设计权衡：本类只关心“何时拉、何时存”，不关心“记忆怎么 ranking”，
 * 这样 ContextCoordinator 可以专心做并发协调与降级。
 */
class CodingContextCoordinator {
  private readonly log = logRuntime.tag('CodingContextCoordinator')

  constructor(
    private readonly memoryHelper: AgentMemoryHelper,
    private readonly memoryDomainService: CodingContextMemoryDomain,
    private readonly knowledgeDomainService: CodingContextKnowledgeDomain,
    private readonly workspaceDomainService: CodingContextWorkspaceDomain
  ) {}

  public async collectSignals(
    messages: ModelMessage[],
    options: CodingContextCollectOptions = {}
  ): Promise<Nullable<CodingContextSignals>> {
    const startedAt = Date.now()
    const workspaceRoot = this.workspaceDomainService.getRootPath()
    const projectMemoryId = this.memoryHelper.getProjectMemoryId(workspaceRoot)
    const taskMemoryId = this.memoryHelper.getTaskMemoryId(messages, workspaceRoot)
    const taskPathHints = this.memoryHelper.getTaskPathHints(messages)
    const symbolHints = this.memoryHelper.getTaskSymbolHints(messages)
    const policy = this.resolveCollectionPolicy(messages, options, taskPathHints, symbolHints)
    this.log.info('coding context collect start', {
      memoryMode: policy.memoryMode,
      reason: policy.reason,
      taskPathHints: taskPathHints.length,
      symbolHints: symbolHints.length,
      maxSteps: toNullable(options.maxSteps),
      developerContext: toNullable(options.developerContext),
    })

    try {
      const memoryStartedAt = Date.now()
      const [projectMemory, taskMemory, currentPaths] = await Promise.all([
        policy.projectMemory ? this.getMemoryByIdOrNull(projectMemoryId) : Promise.resolve(null),
        policy.taskMemory && taskMemoryId
          ? this.getMemoryByIdOrNull(taskMemoryId)
          : Promise.resolve(null),
        this.getCurrentChangedPaths(),
      ])
      this.log.info('coding context memory signals done', {
        skippedProjectMemory: !policy.projectMemory,
        skippedTaskMemory: !policy.taskMemory,
        durationMs: Date.now() - memoryStartedAt,
      })
      const structuralStartedAt = Date.now()
      const structuralPaths =
        policy.structuralPaths && !symbolHints.isEmpty
          ? await this.getStructuralSignalPaths(symbolHints, currentPaths)
          : []
      this.log.info('coding context structural signals done', {
        skipped: !policy.structuralPaths || symbolHints.isEmpty,
        durationMs: Date.now() - structuralStartedAt,
      })
      const recallStartedAt = Date.now()
      const [knowledgeHits, codeKnowledgeHits, recentSessions] = await Promise.all([
        policy.knowledge
          ? this.searchRelevantKnowledge(
              messages,
              workspaceRoot,
              taskPathHints,
              currentPaths,
              structuralPaths,
              symbolHints,
              policy.recallBudget.knowledgeSearchLimit,
              policy.recallBudget.knowledgeReturnLimit
            )
          : Promise.resolve([]),
        policy.codeKnowledge
          ? this.searchRelevantCodeKnowledge(
              messages,
              workspaceRoot,
              taskPathHints,
              currentPaths,
              structuralPaths,
              symbolHints,
              policy.recallBudget.codeKnowledgeSearchLimit,
              policy.recallBudget.codeKnowledgeReturnLimit
            )
          : Promise.resolve([]),
        policy.sessionMemory
          ? this.searchRelevantSessionMemories(
              messages,
              workspaceRoot,
              taskPathHints,
              currentPaths,
              structuralPaths,
              symbolHints,
              policy.recallBudget
            )
          : Promise.resolve([]),
      ])
      this.log.info('coding context recall signals done', {
        skippedKnowledge: !policy.knowledge,
        skippedCodeKnowledge: !policy.codeKnowledge,
        skippedSessionMemory: !policy.sessionMemory,
        knowledgeHits: knowledgeHits.length,
        codeKnowledgeHits: codeKnowledgeHits.length,
        recentSessions: recentSessions.length,
        durationMs: Date.now() - recallStartedAt,
      })
      const verificationStartedAt = Date.now()
      const verificationPlan = policy.verificationPlan
        ? await this.getPlanningVerificationPlan(currentPaths, structuralPaths, taskPathHints)
        : null
      this.log.info('coding context verification signals done', {
        skipped: !policy.verificationPlan,
        suggestions: verificationPlan?.suggestions.length ?? 0,
        durationMs: Date.now() - verificationStartedAt,
      })

      this.log.info('coding context collect end', {
        memoryMode: policy.memoryMode,
        hasProjectMemory: !!projectMemory,
        hasTaskMemory: !!taskMemory,
        currentPaths: currentPaths.length,
        taskPathHints: taskPathHints.length,
        structuralPaths: structuralPaths.length,
        symbolHints: symbolHints.length,
        recentSessions: recentSessions.length,
        knowledgeHits: knowledgeHits.length,
        codeKnowledgeHits: codeKnowledgeHits.length,
        verificationSuggestions: verificationPlan?.suggestions.length ?? 0,
        durationMs: Date.now() - startedAt,
      })

      return {
        workspaceRoot,
        projectMemory,
        taskMemory,
        currentPaths,
        taskPathHints,
        structuralPaths,
        symbolHints,
        recentSessions,
        knowledgeHits,
        codeKnowledgeHits,
        verificationPlan,
      }
    } catch (error) {
      this.log.warn('failed to collect coding context signals', {
        code: AppError.from(error).code,
      })
      return null
    }
  }

  private resolveCollectionPolicy(
    messages: ModelMessage[],
    options: CodingContextCollectOptions,
    taskPathHints: string[],
    symbolHints: string[]
  ): CodingContextCollectionPolicy {
    const promptText = this.collectRecentUserText(messages)
    const wantsMemory = this.hasMemoryRecallIntent(promptText)
    const wantsBroadContext = this.hasBroadContextIntent(promptText)
    const requestedMode = options.memoryMode ?? 'auto'
    if (requestedMode !== 'auto') {
      return this.createCollectionPolicy(
        requestedMode,
        'explicit',
        this.resolveRecallBudget(promptText, requestedMode, wantsMemory, wantsBroadContext)
      )
    }

    const isTrivialInput = this.hasTrivialInput(promptText)
    const hasTaskHints = !taskPathHints.isEmpty
    const maxSteps = options.maxSteps
    const isShortBudget = isNumber(maxSteps) && maxSteps <= 2
    const isSmallBudget = isNumber(maxSteps) && maxSteps <= 4
    const isLightTask = this.hasLightweightIntent(promptText) || isShortBudget
    const isInternalWorkbench = options.developerContext === 'self-iteration-workbench'

    const createPolicy = (memoryMode: ResolvedCodingContextMemoryMode, reason: string) =>
      this.createCollectionPolicy(
        memoryMode,
        reason,
        this.resolveRecallBudget(promptText, memoryMode, wantsMemory, wantsBroadContext)
      )

    if (!wantsMemory && !wantsBroadContext && isTrivialInput) {
      return createPolicy('off', 'trivial-input')
    }

    if (!wantsMemory && !wantsBroadContext && isInternalWorkbench && isLightTask) {
      return createPolicy('off', 'internal-light-task')
    }

    if (!wantsMemory && !wantsBroadContext && isShortBudget) {
      return createPolicy('off', 'short-budget')
    }

    if (!wantsMemory && !wantsBroadContext && isInternalWorkbench && isSmallBudget) {
      return createPolicy('scoped', 'internal-small-budget')
    }

    if (!wantsMemory && !wantsBroadContext && hasTaskHints && (isLightTask || isSmallBudget)) {
      return createPolicy('scoped', 'path-scoped-task')
    }

    if (!wantsMemory && !wantsBroadContext && symbolHints.isEmpty && isLightTask) {
      return createPolicy('scoped', 'light-task')
    }

    return createPolicy(wantsMemory || wantsBroadContext ? 'deep' : 'standard', 'default')
  }

  private createCollectionPolicy(
    memoryMode: ResolvedCodingContextMemoryMode,
    reason: string,
    recallBudget: CodingContextRecallBudget
  ): CodingContextCollectionPolicy {
    if (memoryMode === 'off') {
      return {
        memoryMode,
        reason,
        recallBudget,
        projectMemory: false,
        taskMemory: false,
        structuralPaths: false,
        sessionMemory: false,
        knowledge: false,
        codeKnowledge: false,
        verificationPlan: true,
      }
    }

    if (memoryMode === 'scoped') {
      return {
        memoryMode,
        reason,
        recallBudget,
        projectMemory: true,
        taskMemory: true,
        structuralPaths: true,
        sessionMemory: false,
        knowledge: false,
        codeKnowledge: false,
        verificationPlan: true,
      }
    }

    return {
      memoryMode,
      reason,
      recallBudget,
      projectMemory: true,
      taskMemory: true,
      structuralPaths: true,
      sessionMemory: true,
      knowledge: true,
      codeKnowledge: true,
      verificationPlan: true,
    }
  }

  private resolveRecallBudget(
    promptText: string,
    memoryMode: ResolvedCodingContextMemoryMode,
    wantsMemory: boolean,
    wantsBroadContext: boolean
  ): CodingContextRecallBudget {
    const complexity = this.getRecallComplexity(promptText)
    const isDeep = memoryMode === 'deep' || wantsMemory || wantsBroadContext
    const baseSessionSearchLimit = complexity === 'small' ? 3 : complexity === 'medium' ? 5 : 8
    const baseSessionReturnLimit = complexity === 'small' ? 2 : complexity === 'medium' ? 3 : 4

    return {
      sessionSearchLimit: isDeep ? Math.max(baseSessionSearchLimit, 8) : baseSessionSearchLimit,
      sessionReturnLimit: isDeep ? Math.max(baseSessionReturnLimit, 4) : baseSessionReturnLimit,
      sessionMinScore: 0.005,
      knowledgeSearchLimit: isDeep ? 6 : complexity === 'small' ? 3 : 4,
      knowledgeReturnLimit: isDeep ? 4 : complexity === 'small' ? 2 : 3,
      codeKnowledgeSearchLimit: isDeep ? 7 : complexity === 'small' ? 4 : 5,
      codeKnowledgeReturnLimit: isDeep ? 5 : complexity === 'small' ? 3 : 4,
    }
  }

  private getRecallComplexity(promptText: string): 'small' | 'medium' | 'large' {
    const trimmed = promptText.trim()
    const wordCount = trimmed.split(/\s+/).filter((part) => !part.isBlank).length
    const charCount = trimmed.length

    if (charCount <= 30 || wordCount <= 5) {
      return 'small'
    }

    if (charCount <= 120 || wordCount <= 20) {
      return 'medium'
    }

    return 'large'
  }

  private collectRecentUserText(messages: ModelMessage[]): string {
    return messages
      .filter((message) => message.role === 'user')
      .slice(-3)
      .map((message) => this.collectMessageText(message.content))
      .join('\n')
  }

  private collectMessageText(content: ModelMessage['content']): string {
    if (isString(content)) {
      return content
    }

    if (!isArray(content)) {
      return ''
    }

    return content
      .map((part) => {
        if (isString(part)) {
          return part
        }
        if (!part || !isObject(part)) {
          return ''
        }
        const text = (part as { text?: unknown }).text
        return isString(text) ? text : ''
      })
      .filter((part) => !part.isBlank)
      .join('\n')
  }

  private hasMemoryRecallIntent(text: string): boolean {
    return /记忆|回忆|召回|历史|上次|之前|以前|继续|偏好|约定|经验|近期|最近|memory|recall|remember|previous|last\s+time|history|preference/i.test(
      text
    )
  }

  private hasTrivialInput(text: string): boolean {
    const trimmed = text.trim()
    if (trimmed.isBlank) {
      return true
    }

    return (
      trimmed.length <= 12 &&
      /^(hi|hello|hey|你好|您好|嗨|在吗|在不在|ok|okay|好的|谢谢|thanks|help|帮助|测试|test|\/|\.)[!！。.\s]*$/i.test(
        trimmed
      )
    )
  }

  private hasBroadContextIntent(text: string): boolean {
    return /架构|设计|全局|整体|模块|影响面|排查|根因|分析|重构|方案|上下文|背景|复杂|architecture|design|global|overall|module|impact|investigate|debug|root\s+cause|refactor|context/i.test(
      text
    )
  }

  private hasLightweightIntent(text: string): boolean {
    return /探针|冒烟|只读|不要修改|不修改|检查一下|看一下|验证一下|试试看|发个任务|probe|smoke|read[-\s]?only|do\s+not\s+(edit|modify)|no\s+changes/i.test(
      text
    )
  }

  public async persistMemories({
    initialMessages,
    history,
    codingSession,
    codingSignals,
  }: PersistCodingMemoriesArgs): Promise<void> {
    const candidate = codingSession.getMemoryCandidate()
    const workspaceRoot = this.workspaceDomainService.getRootPath()
    const existingProjectMemory = await this.getMemoryByIdOrNull(
      this.memoryHelper.getProjectMemoryId(workspaceRoot)
    )
    const taskMemoryId = this.memoryHelper.getTaskMemoryId(initialMessages, workspaceRoot)
    const existingTaskMemory = taskMemoryId ? await this.getMemoryByIdOrNull(taskMemoryId) : null

    const buildOptions = {
      initialMessages,
      history,
      candidate,
      workspaceRoot,
      taskPathHints: codingSignals?.taskPathHints,
      structuralPaths: codingSignals?.structuralPaths,
      symbolHints: codingSignals?.symbolHints,
      verificationPlan: toNullable(codingSignals?.verificationPlan),
      existingProjectMemory,
      existingTaskMemory,
    }
    const memoryBundle = this.memoryHelper.buildCodingMemoryBundle(buildOptions)
    const reviewCandidate = memoryBundle
      ? null
      : this.memoryHelper.buildCodingReviewCandidate(buildOptions)
    if (!memoryBundle && !reviewCandidate) {
      return
    }

    const memoryInputs: MemoryUpsertInput[] = memoryBundle
      ? [
          memoryBundle.sessionMemory,
          memoryBundle.projectMemory,
          ...(memoryBundle.taskMemory ? [memoryBundle.taskMemory] : []),
        ]
      : [reviewCandidate].filter((memoryInput): memoryInput is MemoryUpsertInput => !!memoryInput)
    const saveResults = await Promise.allSettled(
      memoryInputs.map((memoryInput) => this.memoryDomainService.upsertMemory(memoryInput))
    )

    const saved = saveResults.filter((result) => result.status === 'fulfilled').length
    const failedResults = saveResults.filter((result) => result.status === 'rejected')

    if (saved > 0) {
      this.log.info(
        memoryBundle ? 'coding memories saved' : 'coding memory review candidate saved',
        {
          saved,
          attempted: memoryInputs.length,
          changedPaths: candidate.changedPaths.length,
          verificationStatus: candidate.verificationStatus,
          reviewState: reviewCandidate?.metadata?.reviewState,
        }
      )
    }

    for (const failure of failedResults) {
      this.log.warn('failed to save coding memory', {
        code: AppError.from(failure.reason).code,
      })
    }
  }

  private async searchRelevantSessionMemories(
    messages: ModelMessage[],
    workspaceRoot: string,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
    recallBudget: CodingContextRecallBudget
  ): Promise<MemorySearchResult[]> {
    const startedAt = Date.now()
    this.log.info('coding context session memory recall start')
    const query = this.memoryHelper.buildRecallQuery(messages, workspaceRoot)
    const results = await this.memoryDomainService.searchMemories(query, {
      kinds: [MemoryKinds.SESSION],
      source: 'agent:coding-session',
      workspaceRoot,
      limit: recallBudget.sessionSearchLimit,
    })

    const filtered = results.filter(
      (memory) =>
        this.getWorkspaceRootFromMemory(memory) === workspaceRoot &&
        this.passesSearchScore(memory, recallBudget.sessionMinScore)
    )

    const ranked = this.memoryHelper
      .rankSessionMemories(filtered, taskPathHints, currentPaths, structuralPaths, symbolHints)
      .slice(0, recallBudget.sessionReturnLimit)
    this.log.info('coding context session memory recall end', {
      searched: results.length,
      filtered: filtered.length,
      hits: ranked.length,
      minScore: recallBudget.sessionMinScore,
      durationMs: Date.now() - startedAt,
    })
    return ranked
  }

  private async searchRelevantKnowledge(
    messages: ModelMessage[],
    workspaceRoot: string,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
    searchLimit: number,
    returnLimit: number
  ): Promise<KnowledgeSearchResult[]> {
    const startedAt = Date.now()
    this.log.info('coding context knowledge recall start')
    try {
      const pathHints = Array.from(
        new Set([...taskPathHints, ...currentPaths, ...structuralPaths])
      ).slice(0, 8)
      const query = [
        this.memoryHelper.buildRecallQuery(messages, workspaceRoot),
        ...pathHints.map((path) => path.split('/').last ?? path),
        ...symbolHints.slice(0, 4),
      ]
        .filter((part) => !part.isBlank)
        .join(' ')

      const results = await this.knowledgeDomainService.searchKnowledge(query, {
        workspaceRoot,
        limit: searchLimit,
        sourceKinds: ['markdown', 'text', 'json', 'config'],
        pathHints,
      })

      const hits = results.slice(0, returnLimit)
      this.log.info('coding context knowledge recall end', {
        searched: results.length,
        hits: hits.length,
        durationMs: Date.now() - startedAt,
      })
      return hits
    } catch (error) {
      this.log.warn('coding context knowledge recall unavailable', {
        code: AppError.from(error).code,
        durationMs: Date.now() - startedAt,
      })
      return []
    }
  }

  private async searchRelevantCodeKnowledge(
    messages: ModelMessage[],
    workspaceRoot: string,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
    searchLimit: number,
    returnLimit: number
  ): Promise<KnowledgeSearchResult[]> {
    const startedAt = Date.now()
    this.log.info('coding context code knowledge recall start')
    try {
      const pathHints = Array.from(
        new Set([...taskPathHints, ...currentPaths, ...structuralPaths])
      ).slice(0, 10)
      const query = [
        this.memoryHelper.buildRecallQuery(messages, workspaceRoot),
        ...pathHints.map((path) => path.split('/').last ?? path),
        ...symbolHints.slice(0, 6),
      ]
        .filter((part) => !part.isBlank)
        .join(' ')

      const results = await this.knowledgeDomainService.searchKnowledge(query, {
        workspaceRoot,
        limit: searchLimit,
        sourceKinds: ['code'],
        pathHints,
        symbolHints,
      })

      const hits = results.slice(0, returnLimit)
      this.log.info('coding context code knowledge recall end', {
        searched: results.length,
        hits: hits.length,
        durationMs: Date.now() - startedAt,
      })
      return hits
    } catch (error) {
      this.log.warn('coding context code knowledge recall unavailable', {
        code: AppError.from(error).code,
        durationMs: Date.now() - startedAt,
      })
      return []
    }
  }

  private async getCurrentChangedPaths(): Promise<string[]> {
    try {
      const entries = await this.workspaceDomainService.listChangedFiles()
      return entries.map((entry) => entry.path).slice(0, 12)
    } catch (error) {
      this.log.debug('changed-path signals unavailable', {
        code: AppError.from(error).code,
      })
      return []
    }
  }

  private async getStructuralSignalPaths(
    symbolHints: string[],
    _currentPaths: string[]
  ): Promise<string[]> {
    // Use workspace kernel search to find files containing symbol hints
    const structuralPaths = new Set<string>()

    try {
      const kernel = await this.workspaceDomainService.getKernel()
      for (const hint of symbolHints.slice(0, 4)) {
        const result = await kernel.search({ query: hint, maxResults: 6 })
        for (const hit of result.hits) {
          structuralPaths.add(hit.path)
        }
      }
    } catch (error) {
      this.log.debug('kernel-based recall signals unavailable', {
        code: AppError.from(error).code,
      })
    }

    return Array.from(structuralPaths).slice(0, 10)
  }

  private async getPlanningVerificationPlan(
    currentPaths: string[],
    structuralPaths: string[],
    taskPathHints: string[]
  ): Promise<Nullable<WorkspaceVerificationPlan>> {
    const changedPaths = !currentPaths.isEmpty
      ? currentPaths
      : !structuralPaths.isEmpty
        ? structuralPaths
        : taskPathHints

    if (!changedPaths.length) {
      return null
    }

    try {
      return await this.workspaceDomainService.suggestVerification({
        changedPaths: changedPaths.slice(0, 8),
        goal: 'quick',
      })
    } catch (error) {
      this.log.debug('verification-plan signals unavailable', {
        code: AppError.from(error).code,
      })
      return null
    }
  }

  private async getMemoryByIdOrNull(id: string): Promise<Nullable<MemoryRecord>> {
    try {
      return await this.memoryDomainService.getMemory(id)
    } catch (error) {
      this.log.debug('编码上下文记忆不可用', {
        id,
        code: AppError.from(error).code,
      })
      return null
    }
  }

  private getWorkspaceRootFromMemory(memory: MemoryRecord): Nullable<string> {
    const workspaceRoot = (memory.metadata as Record<string, unknown>)?.workspaceRoot
    return isString(workspaceRoot) ? workspaceRoot : null
  }

  private passesSearchScore(memory: MemoryRecord, minScore: number): boolean {
    const score = (memory as { score?: unknown }).score
    return !isNumber(score) || score >= minScore
  }
}

export { CodingContextCoordinator }
export { CodingContextCoordinator as AgentCodingContextCoordinator }
export type {
  CodingContextCollectOptions,
  CodingContextKnowledgeDomain,
  CodingContextMemoryCandidateSource,
  CodingContextMemoryDomain,
  CodingContextMemoryMode,
  CodingContextSignals,
  CodingContextWorkspaceDomain,
  PersistCodingMemoriesArgs,
}
