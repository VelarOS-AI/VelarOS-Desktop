import type { ScopedLog } from '@velaros/core/logger'
import {
  AgentModelRuntime,
  type AgentProvider,
  type ResolvedAgentModelRuntime,
} from '@velaros/model-runtime'

import type { ExecutionEventBus } from '../../kernel/execution/ExecutionEventBus'
import { AgentRuntimeEvents } from '../RuntimeEvents'

/**
 * 主进程智能体运行时桥接。
 *
 * 模型选择和供应方创建位于模型运行时包；循环事件映射位于智能体运行时包。
 * 本类只为主进程接线组合这些能力。
 */
class ModelRuntime extends AgentModelRuntime {
  /** 把 agent-runtime 的循环事件映射到主进程执行事件总线。 */
  private readonly runtimeEvents = new AgentRuntimeEvents()

  /** 流式轮次出错时：区分可恢复/终止错误并推送到 UI 事件总线。 */
  public handleStreamError(
    error: any,
    turn: number,
    abortSignal: AbortSignal,
    events: ExecutionEventBus,
    log: ScopedLog
  ): void {
    this.runtimeEvents.handleStreamError(error, turn, abortSignal, events, log)
  }

  /** 整次执行正常结束时的完成信号。 */
  public emitDone(events: ExecutionEventBus): void {
    this.runtimeEvents.emitDone(events)
  }

  /** 上下文压缩完成后推送 token 估算变化，供调试面板展示。 */
  public emitContextCompaction(
    input: {
      turn: number
      estimatedTokensBefore: number
      estimatedTokensAfter: number
      percentBefore: number
      percentAfter: number
      removedMessages: number
      passes: number
      targetPercent: number
    },
    events: ExecutionEventBus
  ): void {
    this.runtimeEvents.emitContextCompaction(input, events)
  }

  /** 用户停止或墙钟超时触发中止时的统一出口。 */
  public emitAbort(events: ExecutionEventBus, message = '运行被终止'): void {
    this.runtimeEvents.emitAbort(events, message)
  }
}

export { ModelRuntime }
export type { AgentProvider, ResolvedAgentModelRuntime as ResolvedAgentRuntime }
export { ModelRuntime as AgentRuntimeHelper }
