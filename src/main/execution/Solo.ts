import type { ModelMessage } from 'ai'

import type { AgentConfig, ExecutionRecord } from '@shared/types'

import type { AgentRunner } from '../agent/AgentRunner'

import type { ExecutionService } from './domain/ExecutionService'
import type { ExecutionEventBus } from './Events'

/**
 * {@link SoloExecutionService.run} 入参。
 */
interface RunSoloExecutionParams {
  /** renderer 会话 id；串联 stream、ExecutionRecord、workspace 上下文。 */
  sourceSessionId: string
  /** 已由 {@link ChatExecutionCoordinator} 转换的历史。 */
  messages: ModelMessage[]
  /** 模型、权限、skills、surface、abortController（由 ManagedRunner 注入）等。 */
  config: AgentConfig
  /** 事件出口；Coordinator 绑到 {@link ChatStreamBridge}。 */
  events: ExecutionEventBus
}

/**
 * **Solo 模式**执行入口的薄包装。
 *
 * ## 在链路中的位置
 * ```
 * ChatExecutionCoordinator.run
 *   → SoloExecutionService.run
 *   → ExecutionService.runManagedExecution（互斥、记录、abort、tool API）
 *   → AgentRunner.streamSoloWorker（@velaros/agent-runtime loop）
 * ```
 *
 * 复杂任务通过主 Agent 的 `dispatch_agent` 工具派发子 Agent，不在此类分支 team 路径。
 * legacy team IPC 仍路由到此服务（见 Coordinator 注释）。
 */
class SoloExecutionService {
  constructor(
    /** 执行生命周期托管：create record、session 互斥、complete/fail/abort。 */
    private readonly executionService: ExecutionService,
    /** 主进程 AgentRunner；实际 multi-turn 在 agent-runtime SoloStreamLoop。 */
    private readonly agentRunner: AgentRunner
  ) {}

  /**
   * 启动一轮 solo 聊天执行并返回最终 {@link ExecutionRecord}。
   *
   * run 回调内补齐 AgentConfig.sessionId / abortController / execution API，
   * 再委托 `streamSoloWorker`；`consumeGuidance` 消费用户中途注入的 guidance 消息。
   */
  public async run(params: RunSoloExecutionParams): Promise<ExecutionRecord> {
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events, consumeGuidance }) => {
        const soloWorkerConfig: AgentConfig = {
          ...params.config,
          sessionId: execution.sourceSessionId,
          abortController,
          execution: executionApi,
        }

        await this.agentRunner.streamSoloWorker(params.messages, soloWorkerConfig, events, {
          consumeGuidance,
        })
      },
    })
  }
}

export { SoloExecutionService }
export type { RunSoloExecutionParams }
