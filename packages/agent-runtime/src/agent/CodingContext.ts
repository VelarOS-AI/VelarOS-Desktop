import type { ModelMessage } from 'ai'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceVerificationPlan,
} from '@velaros/core/types'

import {
  type CodingContextCollectOptions,
  type CodingContextMemoryMode,
  type CodingContextRecallBudget,
  resolveCodingContextCollectionPolicy,
} from './CodingContextPolicy'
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

interface CodingContextMemoryDomain {
  getMemory(id: string): Promise<MemoryRecord>
  searchMemories(query: string, options: MemorySearchOptions): Promise<MemorySearchResult[]>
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

/**
 * CodingContextCoordinator — 代码任务的“上下文采集”协调器。
 *
 * collectSignals：在每轮 prompt 构建之前并行拉取多源信号
 *  - 项目/任务级记忆（MemoryDomain）
 *  - 当前已改文件（WorkspaceDomainService.listChangedFiles）
 *  - 基于符号 hint 的结构性路径（kernel search）
 *  - 普通 / 代码两类 KnowledgeSearchResult
 *  - 建议的 verification plan
 * 任一子查询失败都不会中断主流程，只会让对应字段降级为空数组/null。
 *
 * 设计权衡：本类只关心“何时拉”，不关心“记忆怎么 ranking”，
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
    const policy = resolveCodingContextCollectionPolicy({
      messages,
      options,
      taskPathHints,
      symbolHints,
    })
    this.log.info('coding context collect start', {
      memoryMode: policy.memoryMode,
      reason: policy.reason,
      taskPathHints: taskPathHints.length,
      symbolHints: symbolHints.length,
      developerContext: toNullable(options.developerContext),
      thinkingDepth: toNullable(options.thinkingDepth),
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
              policy.recallBudget,
              options.sessionLineage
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

  private async searchRelevantSessionMemories(
    messages: ModelMessage[],
    workspaceRoot: string,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
    recallBudget: CodingContextRecallBudget,
    sessionLineage: CodingContextCollectOptions['sessionLineage']
  ): Promise<MemorySearchResult[]> {
    const startedAt = Date.now()
    this.log.info('coding context session memory recall start')
    const query = this.memoryHelper.buildRecallQuery(messages, workspaceRoot)
    const results = await this.memoryDomainService.searchMemories(query, {
      kinds: [MemoryKinds.SESSION],
      source: 'agent:coding-session',
      workspaceRoot,
      limit: recallBudget.sessionSearchLimit,
      sessionLineage: toOptional(sessionLineage),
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
    // 使用工作区内核搜索包含符号提示的文件。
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

    if (!changedPaths.length) return null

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
  CodingContextMemoryDomain,
  CodingContextMemoryMode,
  CodingContextSignals,
  CodingContextWorkspaceDomain,
}
