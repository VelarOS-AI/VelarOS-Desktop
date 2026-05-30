import { MaxExecutionStepCount } from '@velaros/core/constants/steps'
import type {
  AgentProviderAdapterConfig,
  ChatConfig,
  ChatProviderId,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'

import { AgentModelResolver } from './AgentModelResolver'
import type { LanguageModelFactory } from './ModelAdapter'
import { modelAdapterRegistry } from './ModelAdapterRegistry'

type AgentProvider = LanguageModelFactory

interface AgentModelRuntimeConfig {
  maxSteps?: number
}

/**
 * 智能体模型运行时门面。
 *
 * 它把供应方工厂创建、角色运行时解析和默认步数上限留在模型包内。
 * 宿主可以把它与自己的事件和运行时接线组合使用。
 */
class AgentModelRuntime {
  private readonly defaultMaxSteps = MaxExecutionStepCount
  private readonly modelResolver = new AgentModelResolver()

  public getMaxSteps(config: AgentModelRuntimeConfig): number {
    return config.maxSteps ?? this.defaultMaxSteps
  }

  public createAgentProvider(
    config: Pick<ChatConfig, 'apiKey' | 'baseURL'> & {
      provider?: ChatProviderId
      adapter?: LooseOptional<AgentProviderAdapterConfig>
      thinkingDepth?: LooseOptional<ThinkingDepth>
    }
  ): AgentProvider {
    return modelAdapterRegistry.createLanguageModelFactory({
      provider: config.provider ?? 'openrouter',
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      adapter: config.adapter,
      thinkingDepth: config.thinkingDepth,
    })
  }

  public async resolveRoleRuntime(
    config: Pick<ChatConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'> & {
      thinkingDepth?: LooseOptional<ThinkingDepth>
    },
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ) {
    return this.modelResolver.resolve(config, systemConfig)
  }
}

export { AgentModelRuntime }
export type { AgentModelRuntimeConfig, AgentProvider }
