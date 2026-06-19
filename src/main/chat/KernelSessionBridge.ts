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
    const input = this.buildSendInput(payload)
    if (!isPresent(input)) {
      void this.runExecutionCoordinator(window, payload)
      return
    }

    const run: PendingKernelChatRun = { window, payload }
    this.enqueue(payload.sessionId, run)
    try {
      await this.controller.send(input)
    } catch (error) {
      this.removePending(payload.sessionId, run)
      throw error
    }
  }

  public async cancel(sessionId: string): Promise<KernelCancelResult> {
    return this.controller.cancel({ sessionId })
  }

  public async provideGuidance(
    payload: ExecutionProvideGuidanceRequest,
    message: ModelMessage
  ): Promise<void> {
    const content = payload.message.textBlocks.join('\n').trim()
    const input = {
      id: payload.message.messageId ?? this.createInputId(payload.sessionId),
      sessionId: payload.sessionId,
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
      message,
    })
  }

  public async answer(payload: ExecutionProvideInputRequest): Promise<void> {
    await this.controller.answer(payload satisfies KernelControllerAnswerInput)
  }

  public async approve(payload: ExecutionResolveConfirmationRequest): Promise<void> {
    await this.controller.approve({
      sessionId: payload.sessionId,
      approved: payload.approved,
      rejectionMessage: payload.rejectionMessage,
      approvalPayload: payload.userActionCardResults,
    } satisfies KernelControllerApprovalInput)
  }

  public async runtimeStatus(sessionId: string): Promise<KernelRuntimeStatus> {
    return this.controller.runtimeStatus({ sessionId })
  }

  public pendingInteraction(
    sessionId: string,
    kind: ExecutionPendingInteractionKind
  ): Nullable<ExecutionPendingInteractionSnapshot> {
    return this.options.executionService.getPendingInteractionForSourceSession(sessionId, kind)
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
        this.options.executionService.provideInputForSourceSession({
          sessionId: input.sessionId,
          answer: input.answer,
        })
      },
      approve: async (input) => {
        this.options.executionService.resolveConfirmationForSourceSession({
          sessionId: input.sessionId,
          approved: input.approved,
          rejectionMessage: input.rejectionMessage,
          userActionCardResults: input.approvalPayload as any,
        })
      },
      runtimeStatus: async (target) => {
        const queuedInputs = await this.inputStore.countPending(target.sessionId)
        return this.policy.resolveRuntimeStatus({
          hasPendingConfirmation:
            this.options.executionService.hasPendingInteractionForSourceSession(
              target.sessionId,
              'confirmation'
            ),
          hasPendingInput: this.options.executionService.hasPendingInteractionForSourceSession(
            target.sessionId,
            'input'
          ),
          running: this.runCoordinator.isRunning(target.sessionId),
          cancelRequested: false,
          queuedInputs,
          backgroundJobs: this.backgroundJobManager.runningForSession(target.sessionId).length,
        })
      },
      cancel: async (target) => {
        this.runCoordinator.interrupt(target.sessionId)
        this.clearPending(target.sessionId)
        this.backgroundJobManager.cancelSession(target.sessionId)
        const aborted = this.options.executionService.abortSourceSession(target.sessionId)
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

  private buildSendInput(payload: ChatSendRequest): Nullable<KernelControllerSendInput> {
    if (!isArray(payload.messages)) return null

    const latestUserMessage = this.findLatestUserMessage(payload.messages)
    if (!isPresent(latestUserMessage)) return null

    const content = latestUserMessage.textBlocks.join('\n').trim()
    if (content.isBlank) return null

    return {
      id: latestUserMessage.messageId ?? this.createInputId(payload.sessionId),
      sessionId: payload.sessionId,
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
      const options = this.buildExecutionRunOptions(payload.sessionId)
      await this.options.executionCoordinator.run(window, payload, options)
    } catch (error) {
      this.log.error('聊天执行异步失败', AppError.from(error))
    }
  }

  private buildExecutionRunOptions(
    sessionId: string
  ): ChatExecutionCoordinatorRunOptions | undefined {
    this.backgroundJobManager.recordStalledJobs({ sessionId })
    const backgroundUpdate = this.backgroundJobManager.drainCompletedNote(sessionId)
    const options: ChatExecutionCoordinatorRunOptions = {
      readBackgroundJobOutput: async (input) => {
        const reader =
          input.mode === 'snapshot'
            ? this.backgroundJobManager.snapshotOutputForSession.bind(this.backgroundJobManager)
            : this.backgroundJobManager.readOutputForSession.bind(this.backgroundJobManager)
        return reader(sessionId, input.jobId)
      },
      waitBackgroundJobs: async (input) =>
        this.backgroundJobManager.waitForSession(sessionId, input),
      cancelBackgroundJob: async (input) => {
        const job = this.backgroundJobManager.cancelForSession(sessionId, input.jobId)
        if (!job) return null
        return this.backgroundJobManager.snapshotOutputForSession(sessionId, job.id)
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
}

export { ChatKernelSessionBridge }
export type { ChatKernelSessionBridgeOptions }
