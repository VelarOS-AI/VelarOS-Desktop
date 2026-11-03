import type { ChatConfig } from '@velaros/ipc'
import { type SystemConfig } from '@velaros/ipc'

import { isFalse } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  ChatProviderId,
  ModelAdapterRegistryApi,
  ModelProviderCollectionApi,
} from '@velaros-ai/velaros/model'

import { isDesktopModelProviderIdSupported } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'

interface ExecutionModelSelection {
  provider?: ChatProviderId
  model?: LooseOptional<string>
  requireExactModel?: boolean
}

export type ExecutionChatConfigResolver = (
  inputChatConfig: ChatConfig,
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
  modelAdapterRegistry: Pick<ModelAdapterRegistryApi, 'supportsProvider'>,
  providerCollection: ModelProviderCollectionApi,
  inputChatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
): ChatConfig {
  const requestProvider = selection.provider
  const requestModel = selection.model?.trim() ?? ''
  const currentRuntime = systemConfig.providerRuntimeConfigs?.find(
    (runtime) => runtime.provider === inputChatConfig.provider
  )
  const chatConfig = currentRuntime
    ? { ...inputChatConfig, apiKey: currentRuntime.apiKey, baseURL: currentRuntime.baseURL }
    : inputChatConfig
  if (
    (!requestProvider || requestProvider === chatConfig.provider) &&
    currentRuntime &&
    !currentRuntime.enabled
  )
    throw userFacingError('VALIDATION', 'The selected model provider is disabled.', {
      key: 'errors.model.providerDisabled',
    })
  if (!isDesktopModelProviderIdSupported(requestProvider ?? chatConfig.provider))
    throw userFacingError('VALIDATION', '模型供应商不在当前产品目录中，请重新选择。', {
      key: 'errors.model.providerUnsupported',
    })

  if (!requestProvider) {
    if (selection.requireExactModel) {
      throw new AppError('VALIDATION', '精确模型执行必须同时指定 provider 和 model。')
    }
    return {
      ...chatConfig,
      model: requestModel || chatConfig.model,
    }
  }

  if (selection.requireExactModel) {
    if (!requestModel) {
      throw new AppError('VALIDATION', '精确模型执行必须同时指定 provider 和 model。')
    }
    const resolution = providerCollection.resolveModelSelection(requestProvider, requestModel)
    const declaredScriptModel = providerCollection
      .requireOperationalManifest(requestProvider)
      .providerScript?.models.find((model) => model.id === requestModel)
    if (
      resolution.didFallback ||
      resolution.model !== requestModel ||
      isFalse(declaredScriptModel?.available)
    ) {
      throw new AppError('VALIDATION', `指定模型 ${requestProvider}/${requestModel} 不可用。`)
    }
  }

  if (requestProvider === chatConfig.provider) {
    if (selection.requireExactModel) {
      const providerRuntimeConfigs = systemConfig.providerRuntimeConfigs ?? []
      const runtimeConfig =
        providerRuntimeConfigs.find((item) => item.provider === requestProvider) ??
        providerCollection.getDefaultRuntimeConfig(requestProvider)
      if (
        !runtimeConfig.enabled ||
        !providerCollection.isRuntimeConfigured({
          runtimeConfig,
          providerRuntimeConfigs,
          apiKeyOverride: chatConfig.apiKey,
          env: process.env,
          supportsProvider: (provider) => modelAdapterRegistry.supportsProvider(provider),
        })
      ) {
        const providerLabel = providerCollection.requireOperationalManifest(requestProvider).label
        throw new AppError('VALIDATION', `${providerLabel} 运行配置不可用，不能执行指定模型。`)
      }
    }
    return {
      ...chatConfig,
      model: requestModel || chatConfig.model,
    }
  }

  const providerRuntimeConfigs = systemConfig.providerRuntimeConfigs ?? []
  const runtimeConfig =
    providerRuntimeConfigs.find((item) => item.provider === requestProvider) ??
    providerCollection.getDefaultRuntimeConfig(requestProvider)

  if (!runtimeConfig.enabled) {
    const providerLabel = providerCollection.requireOperationalManifest(requestProvider).label
    throw new AppError('VALIDATION', `${providerLabel} 未启用，不能作为本次执行的模型 provider。`)
  }

  if (
    !providerCollection.isRuntimeConfigured({
      runtimeConfig,
      providerRuntimeConfigs,
      env: process.env,
      supportsProvider: (provider) => modelAdapterRegistry.supportsProvider(provider),
    })
  ) {
    const providerLabel = providerCollection.requireOperationalManifest(requestProvider).label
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
      providerCollection.resolveModel(requestProvider, runtimeConfig.defaultModel || undefined),
    apiKey: runtimeConfig.apiKey,
    baseURL: runtimeConfig.baseURL,
  }
}

export function createExecutionChatConfigResolver(
  modelAdapterRegistry: Pick<ModelAdapterRegistryApi, 'supportsProvider'>,
  providerCollection: ModelProviderCollectionApi
): ExecutionChatConfigResolver {
  return (chatConfig, systemConfig, selection) =>
    resolveExecutionChatConfig(
      modelAdapterRegistry,
      providerCollection,
      chatConfig,
      systemConfig,
      selection
    )
}
