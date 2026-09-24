import { AppError } from '@velaros-ai/core/error'
import { Log } from '@velaros-ai/core'
import type { ChatSendRequest } from '@velaros/ipc'
import type { SessionExecutionPort } from '../../../main/platform/domain/types/ConversationTypes'
import {
  convergeDisabledEngineRuntime,
  type EngineExecutionCoordinator,
  type EngineExecutionBinding,
} from './EngineExecutionCoordinator'
import { EngineSessionExecution } from './EngineSessionExecution'

/** 主进程提供账户准入、持久绑定与引擎提示词。 */
export interface EngineChatServiceOptions {
  coordinator: EngineExecutionCoordinator
  bindings: { listEngineMemberSessionIds(engineId?: string): Promise<string[]> }
  isEnabled(): boolean
  assertAccess(): void
  preparePrompt(
    payload: ChatSendRequest,
    binding: EngineExecutionBinding,
    signal: AbortSignal
  ): Promise<string>
}

/** 应用拥有外部引擎生命周期，聊天门面只消费会话端口。 */
export interface EngineChatServiceApi {
  resolve(sessionId: string, binding: EngineExecutionBinding): SessionExecutionPort
  reconcileAvailability(): Promise<void>
  stopPlugin(engineId: EngineExecutionBinding['engineId']): Promise<void>
  interrupt(): Promise<void>
  close(): Promise<void>
}

export class EngineChatService implements EngineChatServiceApi {
  private readonly log = Log.tag('EngineChatService')
  private startup: Promise<void> = Promise.resolve()
  private interrupting?: Promise<void>
  private closing?: Promise<void>
  private readonly stoppingPlugins = new Map<string, Promise<void>>()

  constructor(private readonly options: EngineChatServiceOptions) {}

  public resolve(sessionId: string, binding: EngineExecutionBinding): SessionExecutionPort {
    return new EngineSessionExecution(sessionId, binding, {
      engine: this.options.coordinator,
      assertAvailable: () => this.assertAvailable(binding.engineId),
      preparePrompt: async (payload, currentBinding, signal) => {
        await this.startup
        signal.throwIfAborted()
        this.assertAvailable(binding.engineId)
        return this.options.preparePrompt(payload, currentBinding, signal)
      },
    })
  }

  public reconcileAvailability(): Promise<void> {
    if (this.closing) return this.closing
    this.startup = this.options.isEnabled()
      ? Promise.resolve()
      : convergeDisabledEngineRuntime(this.options.bindings, this.options.coordinator).catch(
          (error) => {
            this.log.error('Engine startup cleanup failed', AppError.from(error))
          }
        )
    return this.startup
  }

  public stopPlugin(engineId: EngineExecutionBinding['engineId']): Promise<void> {
    if (this.closing) return this.closing
    const existing = this.stoppingPlugins.get(engineId)
    if (existing) return existing
    const receipt = Promise.withResolvers<void>()
    this.stoppingPlugins.set(engineId, receipt.promise)
    void this.stopBoundPlugin(engineId).then(receipt.resolve, receipt.reject)
    return receipt.promise
  }

  private async stopBoundPlugin(engineId: EngineExecutionBinding['engineId']): Promise<void> {
    const failures: unknown[] = []
    let bound: string[] = []
    try {
      bound = await this.options.bindings.listEngineMemberSessionIds(engineId)
    } catch (error) {
      failures.push(error)
    }
    try {
      await this.options.coordinator.disableEngine(engineId, bound)
    } catch (error) {
      failures.push(error)
    } finally {
      this.stoppingPlugins.delete(engineId)
    }
    if (failures.length) throw new AggregateError(failures, 'Engine plugin cleanup failed.')
  }

  public interrupt(): Promise<void> {
    return this.closing ?? this.stopActive()
  }

  private stopActive(): Promise<void> {
    if (this.interrupting) return this.interrupting
    const receipt = Promise.withResolvers<void>()
    this.interrupting = receipt.promise
    // disable 同步中止已登记运行，之后等待流和 driver 收尾。
    const stopped = this.options.coordinator.disable()
    void Promise.allSettled([stopped, ...this.stoppingPlugins.values()])
      .then((results) => {
        const failures = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : []
        )
        if (failures.length) throw new AggregateError(failures, 'Engine interruption failed.')
      })
      .then(
        () => {
          this.interrupting = undefined
          receipt.resolve()
        },
        (error) => {
          this.interrupting = undefined
          receipt.reject(error)
        }
      )
    return receipt.promise
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const receipt = Promise.withResolvers<void>()
    this.closing = receipt.promise
    void this.closeResources().then(receipt.resolve, receipt.reject)
    return receipt.promise
  }

  private async closeResources(): Promise<void> {
    const stopped = await Promise.allSettled([this.stopActive(), this.startup])
    const failures = stopped.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : []
    )
    try {
      await convergeDisabledEngineRuntime(this.options.bindings, this.options.coordinator)
    } catch (error) {
      failures.push(error)
    }
    if (failures.length) throw new AggregateError(failures, 'Engine shutdown failed.')
  }

  private assertAvailable(engineId: string): void {
    this.options.assertAccess()
    if (
      this.closing ||
      this.interrupting ||
      this.stoppingPlugins.has(engineId) ||
      !this.options.isEnabled()
    )
      throw new AppError('UNAVAILABLE', 'Engine execution is unavailable or stopping.')
  }
}
