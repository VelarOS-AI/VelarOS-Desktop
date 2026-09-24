import { isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { isRuntimeStatusBusy } from '../../domain/rules/ConversationRules'
import { type SessionExecutionRouterApi } from '../runtime/SessionExecutionRouter'
import type {
  ChatHookRuntimeIdleStatus,
  ChatHookRuntimeStatus,
  RuntimeWaitRequest,
  SessionExecutionActivity,
} from '../../domain/types/InspectionTypes'
import { projectHookPendingConfirmation, resolveWaitSettleReason } from '../../domain/rules/InspectionProjections'
import type { SessionInspectionApi } from './SessionInspectionService'

/** 运行检视从当前执行路由取状态，事件账只提供短任务的活动证据。 */
export interface RuntimeInspectionOptions {
  sessions: Pick<SessionInspectionApi, 'resolveHookMemberSessionId'>
  execution: SessionExecutionRouterApi
  activity?(sessionId: string): SessionExecutionActivity
}

/** 只读运行状态与等待；隐藏窗口继续，退出登录中断，应用关闭后封闭准入。 */
export interface RuntimeInspectionApi {
  isSessionBusy(sessionId: string): Promise<boolean>
  status(request: { sessionId: string }): Promise<ChatHookRuntimeStatus>
  wait(
    request: RuntimeWaitRequest,
    authorization?: { assertCurrent(): void }
  ): Promise<ChatHookRuntimeIdleStatus>
  interrupt(): Promise<void>
  close(): Promise<void>
}

export class RuntimeInspectionService implements RuntimeInspectionApi {
  private readonly running = new Set<{ controller: AbortController; drained: Promise<void> }>()
  private interrupting?: Promise<void>
  private closing?: Promise<void>

  constructor(private readonly options: RuntimeInspectionOptions) {}

  public isSessionBusy(sessionId: string): Promise<boolean> {
    return this.run(30_000, async () => {
      const runtime = await this.options.execution.resolve(sessionId)
      const status = await runtime.status()
      return isRuntimeStatusBusy(status)
    })
  }

  public status(request: { sessionId: string }): Promise<ChatHookRuntimeStatus> {
    return this.run(30_000, async (signal) => {
      const resolved = await this.options.sessions.resolveHookMemberSessionId(request.sessionId)
      const runtime = await this.options.execution.resolve(resolved.sessionId)
      const status = await runtime.status()
      signal.throwIfAborted()
      let pendingConfirmation: ChatHookRuntimeStatus['pendingConfirmation']
      if (status.hasPendingConfirmation) {
        const { interaction } = await runtime.pending('confirmation')
        if (interaction?.kind === 'confirmation') {
          pendingConfirmation = projectHookPendingConfirmation(
            interaction.message,
            interaction.userActionCards,
            interaction.confirmationId
          )
        }
      }
      const activity = this.options.activity?.(resolved.sessionId)
      return {
        ...status,
        ...resolved,
        executionEventCount: activity?.executionEventCount ?? 0,
        lastExecutionEventAt: toNullable(activity?.lastExecutionEventAt),
        pendingConfirmation,
      }
    })
  }

  public async wait(
    request: RuntimeWaitRequest,
    authorization?: { assertCurrent(): void }
  ): Promise<ChatHookRuntimeIdleStatus> {
    const timeoutMs = Math.min(300_000, Math.max(1_000, request.timeoutMs ?? 110_000))
    const startupGraceMs = Math.min(
      timeoutMs,
      60_000,
      Math.max(0, request.startupGraceMs ?? 15_000)
    )
    const startedAt = Date.now()
    // 只在轮询间歇保留已完成的采样；读状态卡住时不能把旧采样冒充当前结果。
    let sampled: ChatHookRuntimeIdleStatus | undefined
    try {
      return await this.run(timeoutMs, async (signal, timers) => {
        const resolved = await this.options.sessions.resolveHookMemberSessionId(request.sessionId)
        signal.throwIfAborted()
        authorization?.assertCurrent()
        const initialEvents = this.options.activity?.(resolved.sessionId).executionEventCount
        const runtime = await this.options.execution.resolve(resolved.sessionId)
        let observedRunning = false
        for (;;) {
          sampled = undefined
          const status = await runtime.status()
          signal.throwIfAborted()
          authorization?.assertCurrent()
          const busy = isRuntimeStatusBusy(status)
          const activity = this.options.activity?.(resolved.sessionId)
          const advanced =
            isPresent(initialEvents) &&
            isPresent(activity) &&
            activity.executionEventCount > initialEvents
          observedRunning ||= busy || advanced
          const pendingUser = status.hasPendingConfirmation || status.hasPendingInput
          const elapsed = Date.now() - startedAt
          const timedOut = busy && elapsed >= timeoutMs
          sampled = {
            ...status,
            ...resolved,
            waited: true,
            waitedMs: elapsed,
            timedOut,
            observedRunning,
            settleReason: resolveWaitSettleReason({
              found: resolved.found,
              pendingUser,
              timedOut,
              observedRunning,
              everRan: activity ? activity.executionEventCount > 0 : null,
            }),
            lastExecutionEventAt: toNullable(activity?.lastExecutionEventAt),
          }
          if (
            !resolved.found ||
            pendingUser ||
            (!busy && (observedRunning || elapsed >= startupGraceMs)) ||
            timedOut
          )
            return sampled
          await timers.sleep(Math.min(400, Math.max(1, timeoutMs - elapsed)), { signal })
        }
      })
    } catch (error) {
      authorization?.assertCurrent()
      if (error instanceof AppError && error.code === 'TIMEOUT' && sampled) {
        const timedOut = isRuntimeStatusBusy(sampled)
        return {
          ...sampled,
          waitedMs: Date.now() - startedAt,
          timedOut,
          settleReason: timedOut ? 'timeout' : sampled.settleReason,
        }
      }
      throw error
    }
  }

  public interrupt(): Promise<void> {
    if (this.interrupting) return this.interrupting
    const receipt = Promise.withResolvers<void>()
    this.interrupting = receipt.promise
    const running = [...this.running]
    for (const task of running) task.controller.abort()
    void Promise.all(running.map((task) => task.drained)).then(() => {
      this.interrupting = undefined
      receipt.resolve()
    })
    return receipt.promise
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const receipt = Promise.withResolvers<void>()
    this.closing = receipt.promise
    void this.interrupt().then(receipt.resolve, receipt.reject)
    return receipt.promise
  }

  /** 预算涵盖寻址和状态读取；中断及时结束调用方，并收取底层读取的真实回执。 */
  private async run<T>(
    timeoutMs: number,
    task: (signal: AbortSignal, timers: TimerScope) => Promise<T>
  ): Promise<T> {
    if (this.closing || this.interrupting)
      throw new AppError('UNAVAILABLE', 'Session inspection is stopping.')
    const controller = new AbortController()
    const receipt = Promise.withResolvers<void>()
    const entry = { controller, drained: receipt.promise }
    this.running.add(entry)
    const timers = new TimerScope({ name: 'RuntimeInspectionService' })
    let started = false
    const finish = (): void => {
      this.running.delete(entry)
      receipt.resolve()
    }
    try {
      return await timers.withTimeout(
        timeoutMs,
        async (signal) => {
          started = true
          try {
            signal.throwIfAborted()
            const result = await task(signal, timers)
            signal.throwIfAborted()
            return result
          } finally {
            finish()
          }
        },
        { signal: controller.signal, label: 'inspection.runtime' }
      )
    } catch (error) {
      if (controller.signal.aborted)
        throw new AppError('CANCELLED', 'Session inspection interrupted.', { cause: error })
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw new AppError('TIMEOUT', 'Session inspection timed out.', { cause: error })
      throw error
    } finally {
      if (!started) finish()
      timers.dispose()
    }
  }
}
