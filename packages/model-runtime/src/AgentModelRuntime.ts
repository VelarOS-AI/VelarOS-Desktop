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
 * Agent model runtime facade.
 *
 * It keeps provider factory creation, role runtime resolution, and max-step defaults in the
 * model package. Hosts can compose it with their own event/runtime wiring.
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
