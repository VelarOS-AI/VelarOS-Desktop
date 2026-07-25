import {
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@velaros-ai/core/constants/chat'
import { AppError } from '@velaros-ai/core/error'
import type { ChatConfig, ChatProviderId, SystemConfig } from '@velaros-ai/core/types'
import { isProviderRuntimeConfigured } from '@velaros-ai/core/utils/ProviderRuntimeAvailability'
import type { ModelAdapterRegistry } from '@velaros-ai/model-runtime'

export interface ExecutionModelSelection {
  provider?: ChatProviderId
  model?: LooseOptional<string>
}

export type ExecutionChatConfigResolver = (
  chatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
) => ChatConfig

/**
 * 解析单次执行要使用的模型运行配置快照。
 *
 * 这里保持与普通聊天一致：请求切换供应商时，由目标运行配置提供密钥、
 * 服务地址和默认模型；同一供应商只覆盖本次模型编号。显式切换 provider
 * 必须先确认目标运行配置可用，避免后续 resolver 静默 fallback 到别的 provider。
 */
function resolveExecutionChatConfig(
  modelAdapterRegistry: Pick<ModelAdapterRegistry, 'supportsProvider'>,
  chatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
): ChatConfig {
  const requestProvider = selection.provider
  const requestModel = selection.model?.trim() ?? ''

  if (!requestProvider || requestProvider === chatConfig.provider)
    return {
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

  if (
    !isProviderRuntimeConfigured({
      runtimeConfig,
      providerRuntimeConfigs,
      env: process.env,
      supportsProvider: (provider) => modelAdapterRegistry.supportsProvider(provider),
    })
  ) {
    const providerLabel = getModelProviderManifest(requestProvider).label
    throw new AppError(
      'VALIDATION',
      `${providerLabel} 运行配置不可用，不能作为本次执行的模型 provider。`
    )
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

export function createExecutionChatConfigResolver(
  modelAdapterRegistry: Pick<ModelAdapterRegistry, 'supportsProvider'>
): ExecutionChatConfigResolver {
  return (chatConfig, systemConfig, selection) =>
    resolveExecutionChatConfig(modelAdapterRegistry, chatConfig, systemConfig, selection)
}
