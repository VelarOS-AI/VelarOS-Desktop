import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

import type {
  KernelBackgroundJobManager,
  KernelCancelResult,
  KernelControllerAnswerInput,
  KernelControllerApprovalInput,
  KernelControllerSendInput,
  KernelRuntimeStatus,
  KernelSessionInputStore,
} from '@velaros/agent-runtime'
import {
  buildInternalFollowUpContent,
  InMemoryKernelBackgroundJobOutputStore,
  InMemoryKernelSessionInputStore,
  KernelBackgroundJobManager as DefaultKernelBackgroundJobManager,
  KernelSessionController,
  KernelSessionPolicy,
  KernelSessionRunCoordinator,
} from '@velaros/agent-runtime'
import { createChatStreamScopeKey, readChatStreamSourceSessionId } from '@velaros/core/chat-stream'
import { AppError } from '@velaros/core/error'
import type {
  ChatSendRequest,
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@velaros/core/types'

import type { ExecutionService } from '../execution/domain/ExecutionService'

import type {
  ChatExecutionCoordinator,
  ChatExecutionCoordinatorRunOptions,
} from './ExecutionCoordinator'

interface PendingKernelChatRun {
  window: BrowserWindow
  payload: ChatSendRequest
}

interface KernelScopeSource {
  sessionId: string
  workspaceContextId: Nullable<string>
}

const DefaultKernelBackgroundJobStalledAfterMs = 120_000

interface ChatKernelSessionBridgeOptions {
  executionService: Pick<
    ExecutionService,
    | 'abortSourceSession'
    | 'provideGuidanceForSourceSession'
    | 'provideInputForSourceSession'
    | 'resolveConfirmationForSourceSession'
    | 'hasPendingInteractionForSourceSession'
    | 'getPendingInteractionForSourceSession'
    | 'isRunningForSourceSession'
  >
  executionCoordinator: Pick<ChatExecutionCoordinator, 'run'>
  inputStore?: KernelSessionInputStore
  runCoordinator?: KernelSessionRunCoordinator
  policy?: KernelSessionPolicy
  backgroundJobManager?: KernelBackgroundJobManager
}

class ChatKernelSessionBridge {
  private readonly log = Log.tag('ChatKernelSessionBridge')
  private readonly inputStore: KernelSessionInputStore
  private readonly runCoordinator: KernelSessionRunCoordinator
  private readonly controller: KernelSessionController
  private readonly policy: KernelSessionPolicy
  private readonly backgroundJobManager: KernelBackgroundJobManager
  private readonly pendingRuns = new Map<string, PendingKernelChatRun[]>()
  private readonly scopeSources = new Map<string, KernelScopeSource>()
  private nextInputId = 1

  constructor(private readonly options: ChatKernelSessionBridgeOptions) {
    this.inputStore = options.inputStore ?? new InMemoryKernelSessionInputStore()
    this.runCoordinator = options.runCoordinator ?? new KernelSessionRunCoordinator()
    this.policy = options.policy ?? new KernelSessionPolicy()
    this.backgroundJobManager =
      options.backgroundJobManager ??
      new DefaultKernelBackgroundJobManager({
        stalledAfterMs: DefaultKernelBackgroundJobStalledAfterMs,
        outputStore: new InMemoryKernelBackgroundJobOutputStore(),
      })
    this.controller = this.createController()
  }

  public async send(window: BrowserWindow, payload: ChatSendRequest): Promise<void> {
    const scopeId = this.rememberPayloadScope(payload)
    const input = this.buildSendInput(payload, scopeId)
    if (!isPresent(input)) {
      void this.runExecutionCoordinator(window, payload)
      return
    }

    const run: PendingKernelChatRun = { window, payload }
    this.enqueue(scopeId, run)
    try {
      await this.controller.send(input)
    } catch (error) {
      this.removePending(scopeId, run)
      throw error
    }
  }

  public async cancel(
    input: string | { sessionId: string; workspaceContextId?: LooseOptional<string> }
  ): Promise<KernelCancelResult> {
    const source = isString(input)
      ? { sessionId: input, workspaceContextId: null }
      : { sessionId: input.sessionId, workspaceContextId: toNullable(input.workspaceContextId) }
    const scopeIds = this.resolveCancelScopeIds(source)
    const results = await Promise.all(
      scopeIds.map((scopeId) => this.controller.cancel({ sessionId: scopeId }))
    )

    return {
      aborted: results.some((result) => result.aborted),
    }
  }

  public async provideGuidance(
    payload: ExecutionProvideGuidanceRequest,
    message: ModelMessage
  ): Promise<void> {
    const scopeId = this.rememberScope(payload.sessionId, payload.workspaceContextId)
    const content = payload.message.textBlocks.join('\n').trim()
    const input = {
      id: payload.message.messageId ?? this.createInputId(scopeId),
      sessionId: scopeId,
      role: 'user' as const,
      content,
      delivery: this.policy.resolveDelivery({ kind: 'guidance' }),
      metadata: {
        source: 'chat-guidance',
        runId: toNullable(payload.message.runId),
        turnId: toNullable(payload.message.turnId),
      },
    }
    await this.controller.steer(input)
    await this.options.executionService.provideGuidanceForSourceSession({
      sessionId: payload.sessionId,
      ...(isNonBlankString(payload.workspaceContextId)
        ? { workspaceContextId: payload.workspaceContextId.trim() }
        : {}),
      message,
    })
  }

  public async answer(payload: ExecutionProvideInputRequest): Promise<void> {
    await this.controller.answer({
      ...payload,
      sessionId: this.rememberScope(payload.sessionId, payload.workspaceContextId),
    } satisfies KernelControllerAnswerInput)
  }

  public async approve(payload: ExecutionResolveConfirmationRequest): Promise<void> {
    const scopeId = this.rememberScope(payload.sessionId, payload.workspaceContextId)
    await this.controller.approve({
      sessionId: scopeId,
      approved: payload.approved,
      rejectionMessage: payload.rejectionMessage,
      approvalPayload: payload.userActionCardResults,
    } satisfies KernelControllerApprovalInput)
  }

  public async runtimeStatus(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<KernelRuntimeStatus> {
    return this.controller.runtimeStatus({
      sessionId: this.rememberScope(sessionId, workspaceContextId),
    })
  }

  public pendingInteraction(
    sessionId: string,
    kind: ExecutionPendingInteractionKind,
    workspaceContextId?: LooseOptional<string>
  ): Nullable<ExecutionPendingInteractionSnapshot> {
    return this.options.executionService.getPendingInteractionForSourceSession(
      sessionId,
      kind,
      workspaceContextId
    )
  }

  private createController(): KernelSessionController {
    return new KernelSessionController({
      admit: async (input) => {
        const admitted = await this.inputStore.admit({
          id: input.id,
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          delivery: input.delivery ?? this.policy.resolveDelivery({ kind: 'chat-send' }),
          metadata: input.metadata,
        })
        return {
          inputId: admitted.id,
          sessionId: admitted.sessionId,
          seq: admitted.seq,
        }
      },
      wake: async (target) => {
        void this.runCoordinator
          .wake(
            target.sessionId,
            async ({ sessionId }) => {
              await this.drain(sessionId)
            },
            target.seq
          )
          .catch((error) => {
            this.log.error('kernel session drain failed', AppError.from(error))
          })
      },
      steer: async (input) => {
        await this.inputStore.promoteSteers(input.sessionId)
      },
      answer: async (input) => {
        const source = this.resolveScopeSource(input.sessionId)
        this.options.executionService.provideInputForSourceSession({
          sessionId: source.sessionId,
          workspaceContextId: toOptional(source.workspaceContextId),
          answer: input.answer,
        })
      },
      approve: async (input) => {
        const source = this.resolveScopeSource(input.sessionId)
        this.options.executionService.resolveConfirmationForSourceSession({
          sessionId: source.sessionId,
          workspaceContextId: toOptional(source.workspaceContextId),
          approved: input.approved,
          rejectionMessage: input.rejectionMessage,
          userActionCardResults: input.approvalPayload as any,
        })
      },
      runtimeStatus: async (target) => {
        const source = this.resolveScopeSource(target.sessionId)
        const queuedInputs = await this.inputStore.countPending(target.sessionId)
        return this.policy.resolveRuntimeStatus({
          hasPendingConfirmation:
            this.options.executionService.hasPendingInteractionForSourceSession(
              source.sessionId,
              'confirmation',
              source.workspaceContextId
            ),
          hasPendingInput: this.options.executionService.hasPendingInteractionForSourceSession(
            source.sessionId,
            'input',
            source.workspaceContextId
          ),
          running:
            this.runCoordinator.isRunning(target.sessionId) ||
            this.options.executionService.isRunningForSourceSession(
              source.sessionId,
              source.workspaceContextId
            ),
          cancelRequested: false,
          queuedInputs,
          backgroundJobs: this.backgroundJobManager.runningForSession(target.sessionId).length,
        })
      },
      cancel: async (target) => {
        this.runCoordinator.interrupt(target.sessionId)
        this.clearPending(target.sessionId)
        this.backgroundJobManager.cancelSession(target.sessionId)
        const source = this.resolveScopeSource(target.sessionId)
        const aborted = this.options.executionService.abortSourceSession(
          source.sessionId,
          source.workspaceContextId
        )
        try {
          await this.inputStore.cancel(target.sessionId)
        } finally {
          await this.runCoordinator.awaitIdle(target.sessionId)
          await this.inputStore.dropSession(target.sessionId)
          this.backgroundJobManager.dropSession(target.sessionId)
        }
        return {
          aborted,
        }
      },
    })
  }

  private buildSendInput(
    payload: ChatSendRequest,
    scopeId: string
  ): Nullable<KernelControllerSendInput> {
    if (!isArray(payload.messages)) return null

    const latestUserMessage = this.findLatestUserMessage(payload.messages)
    if (!isPresent(latestUserMessage)) return null

    const content = latestUserMessage.textBlocks.join('\n').trim()
    if (content.isBlank) return null

    return {
      id: latestUserMessage.messageId ?? this.createInputId(scopeId),
      sessionId: scopeId,
      role: 'user',
      content,
      metadata: {
        source: 'chat-send',
        runId: toNullable(latestUserMessage.runId),
        turnId: toNullable(latestUserMessage.turnId),
      },
    }
  }

  private createInputId(sessionId: string): string {
    const inputId = `${sessionId}:input:${this.nextInputId}`
    this.nextInputId += 1
    return inputId
  }

  private findLatestUserMessage(
    messages: ChatSendRequest['messages']
  ): Nullable<ChatSendRequest['messages'][number]> {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message?.role === 'user') return message
    }
    return null
  }

  private enqueue(sessionId: string, run: PendingKernelChatRun): void {
    const queue = this.pendingRuns.get(sessionId) ?? []
    queue.push(run)
    this.pendingRuns.set(sessionId, queue)
  }

  private shift(sessionId: string): Nullable<PendingKernelChatRun> {
    const queue = this.pendingRuns.get(sessionId)
    if (!queue || queue.isEmpty) return null

    const run = toNullable(queue.shift())
    if (queue.isEmpty) {
      this.pendingRuns.delete(sessionId)
    }
    return run
  }

  private clearPending(sessionId: string): void {
    this.pendingRuns.delete(sessionId)
  }

  private removePending(sessionId: string, run: PendingKernelChatRun): void {
    const queue = this.pendingRuns.get(sessionId)
    if (!queue) return

    const index = queue.indexOf(run)
    if (index === -1) return

    queue.splice(index, 1)
    if (queue.isEmpty) {
      this.pendingRuns.delete(sessionId)
    }
  }

  private async drain(sessionId: string): Promise<void> {
    try {
      while (true) {
        const run = this.shift(sessionId)
        if (!isPresent(run)) return

        await this.inputStore.promoteSteers(sessionId)
        await this.inputStore.promoteNextQueued(sessionId)
        await this.runExecutionCoordinator(run.window, run.payload)
      }
    } finally {
      await this.inputStore.dropSession(sessionId)
      this.backgroundJobManager.pruneTerminalJobs()
    }
  }

  private async runExecutionCoordinator(
    window: BrowserWindow,
    payload: ChatSendRequest
  ): Promise<void> {
    try {
      const options = this.buildExecutionRunOptions(this.rememberPayloadScope(payload))
      await this.options.executionCoordinator.run(window, payload, options)
    } catch (error) {
      this.log.error('聊天执行异步失败', AppError.from(error))
    }
  }

  private buildExecutionRunOptions(
    sessionId: string
  ): ChatExecutionCoordinatorRunOptions | undefined {
    // 子 agent 后台 job 注册在「原始 source sessionId」下（SubAgentDispatcher 用 parentCtx.sessionId
    // = AgentRunner config.sessionId = 原始 request.sessionId），而本类对外用的是 scope key
    // (`sessionId::workspaceContextId`)。两者不一致会导致 job 对 read/wait/drain/隐式等待全部「不可见」。
    // 这里统一回退到原始 source sessionId，确保注册与查询用同一个 key。
    const jobSessionId = isNonBlankString(sessionId)
      ? readChatStreamSourceSessionId(sessionId)
      : sessionId
    this.backgroundJobManager.recordStalledJobs({ sessionId: jobSessionId })
    const backgroundUpdate = this.backgroundJobManager.drainCompletedNote(jobSessionId)
    const options: ChatExecutionCoordinatorRunOptions = {
      // 每轮开头排空「已完成后台任务/子 agent」备注，注入父 agent 历史——让父在下一轮立刻收到
      // 子 agent 完成通知，而不是空转轮询。run-start 的 internalFollowUps 只覆盖起跑那一刻。
      drainCompletedBackgroundNote: () => this.backgroundJobManager.drainCompletedNote(jobSessionId),
      // 隐式等待：模型想收尾时若本会话仍有后台子 agent 在跑，阻塞等它们完成（waitForSession 对
      // 当下仍在运行的 job 会阻塞，返回其快照；无在跑 job 时立即返回 []）。返回是否等过 → 决定是否续跑。
      awaitPendingBackgroundJobs: async () => {
        const snapshots = await this.backgroundJobManager.waitForSession(jobSessionId, {})
        return snapshots.length > 0
      },
      readBackgroundJobOutput: async (input) => {
        const reader =
          input.mode === 'snapshot'
            ? this.backgroundJobManager.snapshotOutputForSession.bind(this.backgroundJobManager)
            : this.backgroundJobManager.readOutputForSession.bind(this.backgroundJobManager)
        return reader(jobSessionId, input.jobId)
      },
      waitBackgroundJobs: async (input) =>
        this.backgroundJobManager.waitForSession(jobSessionId, input),
      cancelBackgroundJob: async (input) => {
        const job = this.backgroundJobManager.cancelForSession(jobSessionId, input.jobId)
        if (!job) return null
        return this.backgroundJobManager.snapshotOutputForSession(jobSessionId, job.id)
      },
    }
    if (!isPresent(backgroundUpdate)) return options

    return {
      ...options,
      internalFollowUps: [
        {
          role: 'user',
          content: buildInternalFollowUpContent(backgroundUpdate),
        },
      ],
    }
  }

  private rememberPayloadScope(payload: ChatSendRequest): string {
    return this.rememberScope(payload.sessionId, payload.workspaceContextId)
  }

  private rememberScope(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): string {
    const normalizedContextId = workspaceContextId?.trim() || null
    const scopeId = createChatStreamScopeKey(sessionId, normalizedContextId)
    this.scopeSources.set(scopeId, {
      sessionId,
      workspaceContextId: normalizedContextId,
    })
    return scopeId
  }

  private resolveScopeSource(scopeId: string): KernelScopeSource {
    return this.scopeSources.get(scopeId) ?? {
      sessionId: readChatStreamSourceSessionId(scopeId),
      workspaceContextId: null,
    }
  }

  private resolveCancelScopeIds(source: KernelScopeSource): string[] {
    if (isNonBlankString(source.workspaceContextId)) return [this.rememberScope(source.sessionId, source.workspaceContextId)]

    const scopeIds = new Set<string>()
    for (const [scopeId, scopeSource] of this.scopeSources) {
      if (scopeSource.sessionId === source.sessionId) {
        scopeIds.add(scopeId)
      }
    }
    for (const scopeId of this.pendingRuns.keys()) {
      if (readChatStreamSourceSessionId(scopeId) === source.sessionId) {
        scopeIds.add(scopeId)
      }
    }

    if (scopeIds.size === 0) {
      scopeIds.add(this.rememberScope(source.sessionId, null))
    }

    return [...scopeIds]
  }
}

export { ChatKernelSessionBridge }
export type { ChatKernelSessionBridgeOptions }
