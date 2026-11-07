// 按任务归档整理长期记忆，写入仍由捕获队列原子提交。
import { createMemoryConsolidation, createRuntime } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'
import { type AgentModelResolverApi, createAiSdkModelDriver } from '@velaros-ai/velaros/model'

import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { ConfigServiceApi } from '../services/ConfigService'
import type { MemoryCaptureOptions } from '../services/MemoryCaptureService'

export function createMemoryExtractor(options: {
  config: Pick<ConfigServiceApi, 'systemConfig' | 'chatConfig'>
  selectModel: ExecutionChatConfigResolver
  modelResolver: AgentModelResolverApi
}): MemoryCaptureOptions['extract'] {
  return async (input, signal) => {
    const systemConfig = options.config.systemConfig
    const selected = options.selectModel(options.config.chatConfig, systemConfig, {})
    const runtime = await options.modelResolver.resolve(
      { ...selected, reasoningLevel: 'low' },
      systemConfig,
      signal
    )
    signal.throwIfAborted()
    const model = runtime.provider(runtime.model, {
      ...runtime.modelRequestOptions,
      runtimeContext: {
        ...runtime.modelRequestOptions?.runtimeContext,
        sessionId: input.source.sessionId,
      },
    })
    const task = input.source.task
    const archive = await createRuntime({
      dataDir: task.dataDir,
      workspace: task.workspace,
      project: false,
      agents: false,
      search: false,
      memory: false,
      context: { maintenance: false },
    })
    try {
      const source = await archive.openSession(task.sessionId)
      const result = await createMemoryConsolidation().run({
        task,
        source,
        signal,
        model: createAiSdkModelDriver({
          id: runtime.model,
          model,
          limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 8192 },
        }),
        memory: {
          list: async () => input.existing,
          save: async () => {
            throw new AppError('VALIDATION', 'Memory writes are committed by the capture queue')
          },
          remove: async () => {
            throw new AppError('VALIDATION', 'Memory removal is not part of consolidation')
          },
        },
      })
      return {
        summary: result.summary,
        memories: result.memories.map((entry) => ({
          ...entry,
          evidence: { quote: `任务 ${task.taskId} 的归档材料` },
        })),
      }
    } finally {
      await archive.close()
    }
  }
}
