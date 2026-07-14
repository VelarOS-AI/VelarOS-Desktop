import type {
  AgentProviderAdapterConfig,
  ChatConfig,
  ChatProviderId,
  ReasoningLevel,
  RunProfileSelectionId,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'

import { AgentModelResolver } from './AgentModelResolver'
import type { LanguageModelFactory } from './ModelAdapter'
import { modelAdapterRegistry } from './ModelAdapterRegistry'

type AgentProvider = LanguageModelFactory

/**
 * 智能体模型运行时门面。
 *
 * 它把供应方工厂创建与角色运行时解析留在模型包内。
 * 宿主可以把它与自己的事件和运行时接线组合使用。
 */
class AgentModelRuntime {
  private readonly modelResolver = new AgentModelResolver()

  public createAgentProvider(
    config: Pick<ChatConfig, 'apiKey' | 'baseURL'> & {
      provider?: ChatProviderId
      adapter?: LooseOptional<AgentProviderAdapterConfig>
      thinkingDepth?: LooseOptional<ThinkingDepth>
      reasoningLevel?: LooseOptional<ReasoningLevel>
    }
  ): AgentProvider {
    return modelAdapterRegistry.createLanguageModelFactory({
      provider: config.provider ?? 'openrouter',
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      adapter: config.adapter,
      thinkingDepth: config.thinkingDepth,
      reasoningLevel: config.reasoningLevel,
    })
  }

  public async resolveRoleRuntime(
    config: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'> & {
      thinkingDepth?: LooseOptional<ThinkingDepth>
      reasoningLevel?: LooseOptional<ReasoningLevel>
      runProfile?: LooseOptional<RunProfileSelectionId>
    },
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ) {
    return this.modelResolver.resolve(config, systemConfig)
  }
}

export { AgentModelRuntime }
export type { AgentProvider }
