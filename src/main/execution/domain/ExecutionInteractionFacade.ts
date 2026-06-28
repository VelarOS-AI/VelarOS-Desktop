import type {
  ExecutionInteractions,
  ExecutionRecords,
  ExecutionStore,
  SourceSessionGuard,
} from '@velaros/agent-runtime'
import { createChatStreamScopeKey } from '@velaros/core/chat-stream'
import { AppError } from '@velaros/core/error'
import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  ToolConfirmationDecisionOptions,
} from '@velaros/core/types'

/** 聚合用户确认、追问输入与 sourceSession 级 IPC 解析。 */
class ExecutionInteractionFacade {
  constructor(
    private readonly interactions: ExecutionInteractions,
    private readonly records: ExecutionRecords,
    private readonly sourceSessionGuard: SourceSessionGuard,
    private readonly store: ExecutionStore
  ) {}

  public async awaitConfirmation(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ): Promise<void> {
    return this.interactions.awaitConfirmation(executionId, message, abortSignal, options)
  }

  public async awaitConfirmationDecision(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ): Promise<{ approved: boolean; message: Nullable<string> }> {
    return this.interactions.awaitConfirmationDecision(executionId, message, abortSignal, {
      ...options,
      rejectTerminatesExecution: false,
    })
  }

  public async awaitUserInput(
    executionId: string,
    question: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    return this.interactions.awaitUserInput(executionId, question, abortSignal)
  }

  public resolveConfirmation(
    executionId: string,
    approved: boolean,
    rejectionMessage?: LooseOptional<string>
  ): ExecutionRecord {
    return this.interactions.resolveConfirmation(executionId, approved, rejectionMessage)
  }

  public provideInput(executionId: string, answer: string): ExecutionRecord {
    return this.interactions.provideInput(executionId, answer)
  }

  /** renderer 按 sessionId 回答工具追问；要求存在 awaiting_input 的活跃 execution。 */
  public provideInputForSourceSession(request: ExecutionProvideInputRequest): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(
      request.sessionId,
      ['awaiting_input'],
      request.workspaceContextId
    )

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待输入的执行。')
    }

    return this.provideInput(execution.id, request.answer)
  }

  public hasPendingInteractionForSourceSession(
    sessionId: string,
    kind: ExecutionPendingInteractionKind,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): boolean {
    return isPresent(
      this.getPendingInteractionForSourceSession(sessionId, kind, sourceWorkspaceContextId)
    )
  }

  /**
   * 该 source session 是否有正在执行（pending/running）的 execution。
   * 用 source-aware 查找（同 confirmation 路径），不依赖 runCoordinator 的精确 scope key——
   * 否则 hook 发起、由 renderer 分配 workspaceContextId 的 run 会因 scope 不匹配被误判为未运行。
   */
  public isRunningForSourceSession(
    sessionId: string,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): boolean {
    return isPresent(
      this.findExecutionForSourceSession(sessionId, ['pending', 'running'], sourceWorkspaceContextId)
    )
  }

  public getPendingInteractionForSourceSession(
    sessionId: string,
    kind: ExecutionPendingInteractionKind,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): Nullable<ExecutionPendingInteractionSnapshot> {
    const statuses: Array<ExecutionRecord['status']> =
      kind === 'confirmation' ? ['awaiting_confirmation'] : ['awaiting_input']
    const execution = this.findExecutionForSourceSession(
      sessionId,
      statuses,
      sourceWorkspaceContextId
    )

    if (!execution) return null

    if (kind === 'confirmation') {
      const request = execution.awaitingConfirmation
      if (!request) return null
      return {
        kind: 'confirmation',
        executionId: execution.id,
        message: request.message,
        userActionCards: request.userActionCards,
      }
    }

    const request = execution.awaitingInput
    if (!request) return null
    return {
      kind: 'input',
      executionId: execution.id,
      question: request.question,
    }
  }

  public resolveConfirmationForSourceSession(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(request.sessionId, [
      'awaiting_confirmation',
    ], request.workspaceContextId)

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待确认的执行。')
    }
    const expectedCardIds = new Set(
      (execution.awaitingConfirmation?.userActionCards ?? []).map((card) => card.id)
    )
    const resultCardIds = request.userActionCardResults?.map((result) => result.cardId.trim()) ?? []
    if (!resultCardIds.isEmpty && resultCardIds.some((cardId) => !expectedCardIds.has(cardId))) {
      throw new AppError('VALIDATION', '确认卡片已过期，请忽略这组旧卡片。')
    }

    return this.resolveConfirmation(execution.id, request.approved, request.rejectionMessage)
  }

  /** 按 sourceSessionId 查找处于指定 status 的 execution（优先 active guard）。 */
  private findExecutionForSourceSession(
    sourceSessionId: string,
    statuses: Array<ExecutionRecord['status']>,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): Nullable<ExecutionRecord> {
    const sourceScopeId = createChatStreamScopeKey(sourceSessionId, sourceWorkspaceContextId)
    const activeExecutionId = this.sourceSessionGuard.getActiveExecutionId(sourceScopeId)
    if (activeExecutionId) {
      const activeExecution = this.store.require(activeExecutionId)
      if (statuses.includes(activeExecution.status)) return activeExecution
      return null
    }

    return this.records.findLatestBySourceSession(
      sourceSessionId,
      statuses,
      sourceWorkspaceContextId
    )
  }
}

export { ExecutionInteractionFacade }
