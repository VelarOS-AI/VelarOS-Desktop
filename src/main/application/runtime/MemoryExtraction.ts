// 只做结构化提取的模型调用，没有工具或执行权限；凭据每次从当前配置解析。
import type { AgentModelResolverApi, ModelRequestClientApi } from '@velaros-ai/model'

import {
  MemoryExtractionInstructions,
  MemoryExtractionSchema,
} from '../../domain/rules/MemoryCaptureRules'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { ConfigServiceApi } from '../services/ConfigService'
import type { MemoryCaptureOptions } from '../services/MemoryCaptureService'

export function createMemoryExtractor(options: {
  config: Pick<ConfigServiceApi, 'systemConfig' | 'chatConfig'>
  selectModel: ExecutionChatConfigResolver
  modelResolver: AgentModelResolverApi
  requests: ModelRequestClientApi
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
    return options.requests.generateObject({
      endpoint: 'memory.extraction',
      system: MemoryExtractionInstructions,
      model,
      modelRequestOptions: runtime.modelRequestOptions,
      messages: [{ role: 'user', content: JSON.stringify(input) }],
      schema: MemoryExtractionSchema,
      schemaName: 'MemoryExtraction',
      schemaDescription: 'Evidence-backed memory candidates and a session handoff summary.',
      maxRetries: 0,
      abortSignal: signal,
    })
  }
}
