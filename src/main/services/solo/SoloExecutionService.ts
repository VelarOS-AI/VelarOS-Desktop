import type { ModelMessage } from 'ai'
import type { AgentConfig, ExecutionRecord } from '@shared/types'
import type { AgentRunner } from '../../agent/AgentRunner'
import type { ExecutionService } from '../../domain/execution'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface RunSoloExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  config: AgentConfig
  events: ExecutionEventBus
}

class SoloExecutionService {
  constructor(
    private readonly executionService: ExecutionService,
    private readonly agentRunner: AgentRunner
  ) {}

  async run(params: RunSoloExecutionParams): Promise<ExecutionRecord> {
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events }) => {
        const soloWorkerConfig: AgentConfig = {
          ...params.config,
          sessionId: execution.sourceSessionId,
          abortController,
          execution: executionApi,
        }

        await this.agentRunner.streamSoloWorker(params.messages, soloWorkerConfig, events)
      },
    })
  }
}

export { SoloExecutionService }
export type { RunSoloExecutionParams }
