import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import { MemoryKinds } from '@shared/constants/storage'
import type {
  MemoryRecord,
  MemoryUpsertInput,
  WorkspaceVerificationPlan,
} from '@shared/types'
import type {
  KnowledgeDomainService,
  KnowledgeSearchResult,
} from '../../domain/knowledge'
import type { MemoryDomainService } from '../../domain/memory'
import type { WorkspaceDomainService } from '../../domain/workspace'
import type { CodingSessionTracker } from '../CodingSessionTracker'
import type { CodingContextSignals } from './AgentContextHelper'
import { AgentMemoryHelper } from './AgentMemoryHelper'

interface PersistCodingMemoriesArgs {
  initialMessages: ModelMessage[]
  history: ModelMessage[]
  codingSession: CodingSessionTracker
  codingSignals: CodingContextSignals | null
}

class AgentCodingContextCoordinator {
  private readonly log = Log.tag('AgentCodingContextCoordinator')

  constructor(
    private readonly memoryHelper: AgentMemoryHelper,
    private readonly memoryDomainService: MemoryDomainService,
    private readonly knowledgeDomainService: KnowledgeDomainService,
    private readonly workspaceDomainService: WorkspaceDomainService,
  ) {}

  async collectSignals(messages: ModelMessage[]): Promise<CodingContextSignals | null> {
    const workspaceRoot = this.workspaceDomainService.getRootPath()
    const projectMemoryId = this.memoryHelper.getProjectMemoryId(workspaceRoot)
    const taskMemoryId = this.memoryHelper.getTaskMemoryId(messages, workspaceRoot)
    const taskPathHints = this.memoryHelper.getTaskPathHints(messages)
    const symbolHints = this.memoryHelper.getTaskSymbolHints(messages)

    try {
      const [projectMemory, taskMemory, currentPaths] = await Promise.all([
        this.getMemoryByIdOrNull(projectMemoryId),
        taskMemoryId ? this.getMemoryByIdOrNull(taskMemoryId) : Promise.resolve(null),
        this.getCurrentChangedPaths(),
      ])
      const structuralPaths = await this.getStructuralSignalPaths(symbolHints, currentPaths)
      const knowledgeHits = await this.searchRelevantKnowledge(
        messages,
        workspaceRoot,
        taskPathHints,
        currentPaths,
        structuralPaths,
        symbolHints,
      )
      const codeKnowledgeHits = await this.searchRelevantCodeKnowledge(
        messages,
        workspaceRoot,
        taskPathHints,
        currentPaths,
        structuralPaths,
        symbolHints,
      )
      const recentSessions = await this.searchRelevantSessionMemories(
        messages,
        workspaceRoot,
        taskPathHints,
        currentPaths,
        structuralPaths,
        symbolHints,
      )
      const verificationPlan = await this.getPlanningVerificationPlan(
        currentPaths,
        structuralPaths,
        taskPathHints,
      )

      this.log.debug('coding context signals collected', {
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
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  async persistMemories({
    initialMessages,
    history,
    codingSession,
    codingSignals,
  }: PersistCodingMemoriesArgs): Promise<void> {
    const candidate = codingSession.getMemoryCandidate()
    const workspaceRoot = this.workspaceDomainService.getRootPath()
    const existingProjectMemory = await this.getMemoryByIdOrNull(
      this.memoryHelper.getProjectMemoryId(workspaceRoot),
    )
    const taskMemoryId = this.memoryHelper.getTaskMemoryId(initialMessages, workspaceRoot)
    const existingTaskMemory = taskMemoryId ? await this.getMemoryByIdOrNull(taskMemoryId) : null

    const memoryBundle = this.memoryHelper.buildCodingMemoryBundle({
      initialMessages,
      history,
      candidate,
      workspaceRoot,
      taskPathHints: codingSignals?.taskPathHints,
      structuralPaths: codingSignals?.structuralPaths,
      symbolHints: codingSignals?.symbolHints,
      verificationPlan: codingSignals?.verificationPlan ?? null,
      existingProjectMemory,
      existingTaskMemory,
    })
    if (!memoryBundle) {
      return
    }

    const memoryInputs: MemoryUpsertInput[] = [
      memoryBundle.sessionMemory,
      memoryBundle.projectMemory,
      ...(memoryBundle.taskMemory ? [memoryBundle.taskMemory] : []),
    ]
    const saveResults = await Promise.allSettled(
      memoryInputs.map((memoryInput) => this.memoryDomainService.upsertMemory(memoryInput)),
    )

    const saved = saveResults.filter((result) => result.status === 'fulfilled').length
    const failedResults = saveResults.filter((result) => result.status === 'rejected')

    if (saved > 0) {
      this.log.info('coding memories saved', {
        saved,
        attempted: memoryInputs.length,
        changedPaths: candidate.changedPaths.length,
        verificationStatus: candidate.verificationStatus,
      })
    }

    for (const failure of failedResults) {
      this.log.warn('failed to save coding memory', {
        error: AppError.getMessage(failure.reason),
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
  ): Promise<MemoryRecord[]> {
    const query = this.memoryHelper.buildRecallQuery(messages, workspaceRoot)
    const results = await this.memoryDomainService.searchMemories(query, {
      kinds: [MemoryKinds.SESSION],
      source: 'agent:coding-session',
      workspaceRoot,
      limit: 8,
    })

    const filtered = results.filter((memory) => this.getWorkspaceRootFromMemory(memory) === workspaceRoot)

    return this.memoryHelper
      .rankSessionMemories(filtered, taskPathHints, currentPaths, structuralPaths, symbolHints)
      .slice(0, 3)
  }

  private async searchRelevantKnowledge(
    messages: ModelMessage[],
    workspaceRoot: string,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
  ): Promise<KnowledgeSearchResult[]> {
    try {
      const pathHints = Array.from(new Set([
        ...taskPathHints,
        ...currentPaths,
        ...structuralPaths,
      ])).slice(0, 8)
      const query = [
        this.memoryHelper.buildRecallQuery(messages, workspaceRoot),
        ...pathHints.map((path) => path.split('/').last ?? path),
        ...symbolHints.slice(0, 4),
      ]
        .filter((part) => !part.isBlank)
        .join(' ')

      const results = await this.knowledgeDomainService.searchKnowledge(query, {
        workspaceRoot,
        limit: 4,
        sourceKinds: ['markdown', 'text', 'json', 'config'],
        pathHints,
      })

      return results.slice(0, 3)
    } catch (error) {
      this.log.debug('knowledge recall unavailable', {
        error: AppError.getMessage(error),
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
  ): Promise<KnowledgeSearchResult[]> {
    try {
      const pathHints = Array.from(new Set([
        ...taskPathHints,
        ...currentPaths,
        ...structuralPaths,
      ])).slice(0, 10)
      const query = [
        this.memoryHelper.buildRecallQuery(messages, workspaceRoot),
        ...pathHints.map((path) => path.split('/').last ?? path),
        ...symbolHints.slice(0, 6),
      ]
        .filter((part) => !part.isBlank)
        .join(' ')

      const results = await this.knowledgeDomainService.searchKnowledge(query, {
        workspaceRoot,
        limit: 5,
        sourceKinds: ['code'],
        pathHints,
        symbolHints,
      })

      return results.slice(0, 4)
    } catch (error) {
      this.log.debug('code knowledge recall unavailable', {
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private async getCurrentChangedPaths(): Promise<string[]> {
    try {
      const entries = await this.workspaceDomainService.listChangedFiles()
      return entries.map((entry) => entry.path).slice(0, 12)
    } catch {
      return []
    }
  }

  private async getStructuralSignalPaths(
    symbolHints: string[],
    currentPaths: string[],
  ): Promise<string[]> {
    const structuralPaths = new Set<string>()

    try {
      if (currentPaths.length) {
        const impact = await this.workspaceDomainService.analyzeImpact({
          changedPaths: currentPaths.slice(0, 6),
          maxDepth: 1,
        })

        for (const path of impact.affectedPaths.slice(0, 8)) {
          if (!currentPaths.includes(path)) {
            structuralPaths.add(path)
          }
        }
      }
    } catch (error) {
      this.log.debug('impact-based recall signals unavailable', {
        error: AppError.getMessage(error),
      })
    }

    try {
      for (const symbolHint of symbolHints.slice(0, 4)) {
        const [exportMatches, matches] = await Promise.all([
          this.workspaceDomainService.listExports({
            query: symbolHint,
            limit: 4,
          }),
          this.workspaceDomainService.findSymbols({
            query: symbolHint,
            limit: 4,
          }),
        ])

        for (const match of [...exportMatches, ...matches]) {
          structuralPaths.add(match.path)
        }
      }
    } catch (error) {
      this.log.debug('symbol-based recall signals unavailable', {
        error: AppError.getMessage(error),
      })
    }

    return Array.from(structuralPaths).slice(0, 10)
  }

  private async getPlanningVerificationPlan(
    currentPaths: string[],
    structuralPaths: string[],
    taskPathHints: string[],
  ): Promise<WorkspaceVerificationPlan | null> {
    const changedPaths = currentPaths.length
      ? currentPaths
      : structuralPaths.length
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
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  private async getMemoryByIdOrNull(id: string): Promise<MemoryRecord | null> {
    try {
      return await this.memoryDomainService.getMemory(id)
    } catch {
      return null
    }
  }

  private getWorkspaceRootFromMemory(memory: MemoryRecord): string | null {
    const workspaceRoot = (memory.metadata as Record<string, unknown>)?.workspaceRoot
    return typeof workspaceRoot === 'string' ? workspaceRoot : null
  }
}

export { AgentCodingContextCoordinator }
