import { AppError } from '@shared/error'
import {
  ChatRuntimeEvents,
} from '@shared/types'
import type {
  ExecutionRecord,
  StreamStatePayload,
} from '@shared/types'
import { ExecutionRecordManager } from './ExecutionRecordManager'

interface PendingInputResolver {
  resolve: (answer: string) => void
  reject: (error: unknown) => void
}

interface ConfirmationDecision {
  approved: boolean
  message: string | null
}

interface PendingConfirmationResolver {
  resolve: (decision: ConfirmationDecision) => void
  reject: (error: unknown) => void
  rejectTerminatesExecution: boolean
}

type PendingInputResolvers = Map<string, PendingInputResolver>
type PendingConfirmationResolvers = Map<string, PendingConfirmationResolver>

class ExecutionInteractionCoordinator {
  private readonly pendingInputResolvers: PendingInputResolvers = new Map()
  private readonly pendingConfirmationResolvers: PendingConfirmationResolvers = new Map()

  constructor(
    private readonly records: ExecutionRecordManager,
    private readonly emitExecutionState: (executionId: string, payload: StreamStatePayload) => void,
    private readonly emitExecutionDebug: (executionId: string) => void,
  ) {}

  failPending(executionId: string, error: string): void {
    const pendingConfirmationResolver = this.pendingConfirmationResolvers.get(executionId)
    if (pendingConfirmationResolver) {
      this.pendingConfirmationResolvers.delete(executionId)
      pendingConfirmationResolver.reject(new AppError('EXECUTION_ABORTED', error))
    }

    const pendingInputResolver = this.pendingInputResolvers.get(executionId)
    if (pendingInputResolver) {
      this.pendingInputResolvers.delete(executionId)
      pendingInputResolver.reject(new AppError('EXECUTION_ABORTED', error))
    }
  }

  async awaitConfirmation(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
  ): Promise<void> {
    await this.awaitConfirmationDecision(executionId, message, abortSignal, {
      rejectTerminatesExecution: true,
    })
  }

  async awaitConfirmationDecision(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
    options: { rejectTerminatesExecution?: boolean } = {},
  ): Promise<ConfirmationDecision> {
    const execution = this.records.transition(executionId, 'awaiting_confirmation')
    this.records.setTaskStatus(execution.id, execution.currentTaskId, 'awaiting_confirmation')
    this.records.setAwaitingConfirmation(executionId, message)
    this.emitExecutionDebug(executionId)
    this.emitExecutionState(
      executionId,
      ChatRuntimeEvents.awaitingConfirmation(executionId, message)
    )

    return new Promise<ConfirmationDecision>((resolve, reject) => {
      if (abortSignal?.aborted) {
        this.pendingConfirmationResolvers.delete(executionId)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
        return
      }

      const onAbort = (): void => {
        this.pendingConfirmationResolvers.delete(executionId)
        this.records.clearAwaitingConfirmation(executionId)
        this.emitExecutionDebug(executionId)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
      }

      abortSignal?.addEventListener('abort', onAbort, { once: true })
      this.pendingConfirmationResolvers.set(executionId, {
        resolve: (decision) => {
          abortSignal?.removeEventListener('abort', onAbort)
          resolve(decision)
        },
        reject: (error) => {
          abortSignal?.removeEventListener('abort', onAbort)
          reject(error)
        },
        rejectTerminatesExecution: options.rejectTerminatesExecution !== false,
      })
    })
  }

  async awaitUserInput(
    executionId: string,
    question: string,
    abortSignal?: AbortSignal,
  ): Promise<string> {
    const execution = this.records.transition(executionId, 'awaiting_input')
    this.records.setTaskStatus(execution.id, execution.currentTaskId, 'awaiting_input')
    this.records.setAwaitingInput(executionId, question)
    this.emitExecutionDebug(executionId)
    this.emitExecutionState(executionId, ChatRuntimeEvents.awaitingInput(executionId, question))

    return new Promise<string>((resolve, reject) => {
      if (abortSignal?.aborted) {
        this.pendingInputResolvers.delete(executionId)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
        return
      }

      const onAbort = (): void => {
        this.pendingInputResolvers.delete(executionId)
        this.records.clearAwaitingInput(executionId)
        this.emitExecutionDebug(executionId)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
      }

      abortSignal?.addEventListener('abort', onAbort, { once: true })
      this.pendingInputResolvers.set(executionId, {
        resolve: (answer) => {
          abortSignal?.removeEventListener('abort', onAbort)
          resolve(answer)
        },
        reject: (error) => {
          abortSignal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      })
    })
  }

  resolveConfirmation(
    executionId: string,
    approved: boolean,
    rejectionMessage?: string | null
  ): ExecutionRecord {
    const execution = this.records.getExecution(executionId)
    const resolver = this.pendingConfirmationResolvers.get(executionId)
    const normalizedRejectionMessage = rejectionMessage?.trim() || null

    if (resolver) {
      this.pendingConfirmationResolvers.delete(executionId)
      if (approved) {
        resolver.resolve({ approved: true, message: null })
      } else if (resolver.rejectTerminatesExecution) {
        resolver.reject(new AppError('EXECUTION_DENIED', '用户拒绝了本次确认请求。'))
      } else {
        resolver.resolve({ approved: false, message: normalizedRejectionMessage })
      }
    }

    if (!approved) {
      if (resolver && !resolver.rejectTerminatesExecution) {
        const runningExecution = this.records.transition(executionId, 'running')
        this.records.setTaskStatus(execution.id, runningExecution.currentTaskId, 'running')
        const updatedExecution = this.records.clearAwaitingConfirmation(executionId)
        this.emitExecutionDebug(executionId)
        return updatedExecution
      }

      const failedExecution = this.records.transition(executionId, 'failed')
      if (failedExecution.currentTaskId) {
        this.records.failTask(failedExecution.id, failedExecution.currentTaskId, '用户拒绝了本次确认请求。')
      }

      this.records.clearAwaitingConfirmation(executionId)
      this.records.clearAwaitingInput(executionId)
      const updatedExecution = this.records.setExecutionError(executionId, '用户拒绝了本次确认请求。')
      this.emitExecutionDebug(executionId)
      return updatedExecution
    }

    const runningExecution = this.records.transition(executionId, 'running')
    this.records.setTaskStatus(execution.id, runningExecution.currentTaskId, 'running')
    const updatedExecution = this.records.clearAwaitingConfirmation(executionId)
    this.emitExecutionDebug(executionId)
    return updatedExecution
  }

  provideInput(executionId: string, answer: string): ExecutionRecord {
    const resolver = this.pendingInputResolvers.get(executionId)
    if (resolver) {
      this.pendingInputResolvers.delete(executionId)
      resolver.resolve(answer)
    }

    const execution = this.records.transition(executionId, 'running')
    this.records.setTaskStatus(execution.id, execution.currentTaskId, 'running')
    const updatedExecution = this.records.clearAwaitingInput(executionId)
    this.emitExecutionDebug(executionId)
    return updatedExecution
  }
}

export { ExecutionInteractionCoordinator }
export type {
  PendingConfirmationResolvers,
  PendingInputResolvers,
}
