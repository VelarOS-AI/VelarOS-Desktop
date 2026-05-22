import { getDefaultProviderRuntimeConfig, getResolvedProviderModel } from '@shared/constants/chat'
import type { ChatConfig, ChatProviderId, SystemConfig } from '@shared/types'

interface ExecutionModelSelection {
  provider?: ChatProviderId
  model?: LooseOptional<string>
}

/**
 * Resolve the model runtime snapshot for a single execution.
 *
 * This mirrors normal chat behavior: when a request switches provider, the
 * provider-specific runtime config owns apiKey/baseURL/default model.
 */
export function resolveExecutionChatConfig(
  chatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
): ChatConfig {
  const requestProvider = selection.provider
  const requestModel = selection.model?.trim() ?? ''

  if (!requestProvider || requestProvider === chatConfig.provider) {
    return {
      ...chatConfig,
      model: requestModel || chatConfig.model,
    }
  }

  const runtimeConfig =
    systemConfig.providerRuntimeConfigs.find((item) => item.provider === requestProvider) ??
    getDefaultProviderRuntimeConfig(requestProvider)

  return {
    ...chatConfig,
    provider: requestProvider,
    model:
      requestModel ||
      getResolvedProviderModel(requestProvider, runtimeConfig.defaultModel || undefined),
    apiKey: runtimeConfig.apiKey,
    baseURL: runtimeConfig.baseURL,
  }
}
