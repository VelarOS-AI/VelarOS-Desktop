import { AppError } from '@velaros/core/error'
import type { ScopedLog } from '@velaros/core/logger'
import { ChatRuntimeEvents } from '@velaros/core/types'
import type { ChatRuntimeEvent } from '@velaros/core/types'

interface AgentRuntimeEventBus {
  emitRuntime(event: ChatRuntimeEvent): void
}

interface AgentRuntimeContextCompactionPayload {
  turn: number
  estimatedTokensBefore: number
  estimatedTokensAfter: number
  percentBefore: number
  percentAfter: number
  removedMessages: number
  passes: number
  targetPercent: number
}

/**
 * Agent loop runtime event helper.
 *
 * This keeps abort/max-step/context-compaction/error mapping outside host-specific runtime
 * wiring. Hosts only need to provide an event bus with emitRuntime.
 */
class AgentRuntimeEvents {
  handleStreamError(
    error: unknown,
    turn: number,
    abortSignal: AbortSignal,
    events: AgentRuntimeEventBus,
    log: ScopedLog
  ): void {
    const appError = AppError.from(error)
    if (this.isAbortError(error, appError, abortSignal)) {
      const message = this.getAbortMessage(appError, abortSignal)
      log.info('stream aborted', { turn, message })
      this.emitAbort(events, message)
      return
    }

    log.error('stream error', appError)
    events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
  }

  emitMaxStepsReached(steps: number, events: AgentRuntimeEventBus, log: ScopedLog): void {
    log.warn('max steps reached', { steps })
    events.emitRuntime(ChatRuntimeEvents.maxSteps(steps))
    this.emitDone(events)
  }

  emitDone(events: AgentRuntimeEventBus): void {
    events.emitRuntime(ChatRuntimeEvents.done())
  }

  emitContextCompaction(
    input: AgentRuntimeContextCompactionPayload,
    events: AgentRuntimeEventBus
  ): void {
    events.emitRuntime(ChatRuntimeEvents.contextCompaction(input))
  }

  emitAbort(events: AgentRuntimeEventBus, message = '运行被终止'): void {
    events.emitRuntime(ChatRuntimeEvents.aborted(message, undefined, 'EXECUTION_ABORTED'))
  }

  isAbortError(originalError: unknown, error: AppError, abortSignal: AbortSignal): boolean {
    if (abortSignal.aborted) {
      return true
    }

    if (error.code === 'EXECUTION_ABORTED') {
      return true
    }

    const cause = error.cause
    const originalName = this.readErrorName(originalError)
    const causeName = this.readErrorName(cause)
    if (originalName === 'AbortError' || causeName === 'AbortError') {
      return true
    }

    const normalized = error.message.toLowerCase()
    return (
      normalized.includes('abort') ||
      normalized.includes('cancelled') ||
      normalized.includes('canceled')
    )
  }

  getAbortMessage(error: AppError, abortSignal: AbortSignal): string {
    const reason = abortSignal.reason
    if (typeof reason === 'string' && !isBlankText(reason)) {
      return reason
    }

    return isBlankText(error.message) ? '运行被终止' : error.message
  }

  private readErrorName(error: unknown): string | null {
    return error instanceof Error ? error.name : null
  }
}

function isBlankText(value: string): boolean {
  return value.trim().length === 0
}

export { AgentRuntimeEvents }
export type { AgentRuntimeContextCompactionPayload, AgentRuntimeEventBus }
