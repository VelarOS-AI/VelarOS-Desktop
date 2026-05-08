import type { ModelMessage } from 'ai'
import type { AgentConfig, ExecutionRecord } from '@shared/types'
import type { AgentRunner } from '../../agent/AgentRunner'
import type { ExecutionService } from '../../domain/execution'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface RunSoloExecutionParams {
  /** renderer 会话 id，用来串联 stream、执行记录和工作区上下文。 */
  sourceSessionId: string
  /** 已转换好的模型消息历史。 */
  messages: ModelMessage[]
  /** 本次执行的模型、权限、技能、abortController 等配置。 */
  config: AgentConfig
  /** 对 renderer 输出 agent/state/debug 事件的总线。 */
  events: ExecutionEventBus
}

/** Solo 模式执行服务：只负责把 ExecutionService 的生命周期包装到 AgentRunner 上。 */
class SoloExecutionService {
  constructor(
    /** 统一创建/完成/失败/中断执行记录。 */
    private readonly executionService: ExecutionService,
    /** 真正运行 LLM + tool loop 的执行引擎。 */
    private readonly agentRunner: AgentRunner
  ) {}

  async run(params: RunSoloExecutionParams): Promise<ExecutionRecord> {
    // TODO[主链路-18]: solo 执行先进入 ExecutionService 的托管模板，确保每次模型执行都有记录、互斥、abortController 和工具执行 API。
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events }) => {
        // AgentConfig 在进入 AgentRunner 前补齐 sessionId、abort 和工具执行 API。
        const soloWorkerConfig: AgentConfig = {
          ...params.config,
          sessionId: execution.sourceSessionId,
          abortController,
          execution: executionApi,
        }

        // TODO[主链路-19]: 生命周期准备好后进入 AgentRunner.streamSoloWorker；从这里开始真正的 LLM + tool loop，并通过 events 回传文本/工具事件。
        await this.agentRunner.streamSoloWorker(params.messages, soloWorkerConfig, events)
      },
    })
  }
}

export { SoloExecutionService }
export type { RunSoloExecutionParams }
