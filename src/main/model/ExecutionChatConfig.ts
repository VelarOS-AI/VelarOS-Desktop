import {
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@shared/constants/chat'
import { AppError } from '@shared/error'
import type { ChatConfig, ChatProviderId, SystemConfig } from '@shared/types'

interface ExecutionModelSelection {
  provider?: ChatProviderId
  model?: LooseOptional<string>
}

/**
 * 解析单次执行要使用的模型运行配置快照。
 *
 * 这里保持与普通聊天一致：请求切换 provider 时，由该 provider 的运行配置提供
 * apiKey、baseURL 和默认模型。同 provider 只覆盖本次模型 id，不在本层判定 enabled；
 * 当前 provider 是否可用以及 provider-pool fallback 统一由 AgentModelResolver 处理。
 */
export function resolveExecutionChatConfig(
  chatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
): ChatConfig {
  const requestProvider = selection.provider
  const requestModel = selection.model?.trim() ?? ''

  if (!requestProvider || requestProvider === chatConfig.provider) return {
      ...chatConfig,
      model: requestModel || chatConfig.model,
    }

  const providerRuntimeConfigs = systemConfig.providerRuntimeConfigs ?? []
  const runtimeConfig =
    providerRuntimeConfigs.find((item) => item.provider === requestProvider) ??
    getDefaultProviderRuntimeConfig(requestProvider)

  if (!runtimeConfig.enabled) {
    const providerLabel = getModelProviderManifest(requestProvider).label
    throw new AppError('VALIDATION', `${providerLabel} 未启用，不能作为本次执行的模型 provider。`)
  }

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
