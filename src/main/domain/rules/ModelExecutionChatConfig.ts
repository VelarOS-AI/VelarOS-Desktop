import type { ChatConfig, SystemConfig } from '@velaros/ipc'

import { isFalse } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  ChatProviderId,
  ModelProviderCollectionApi,
  AgentModelResolverApi,
  ModelSelection,
  ResolvedAgentModelRuntime,
} from '@velaros-ai/velaros/model'

import {
  desktopProviderProtocol,
  isDesktopModelProviderPresetSupported,
} from '@shared/DesktopModelCatalog'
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

/** 选择本次产品模型；凭据和运行可用性由紧接着调用的 Platform resolver 统一解析。 */
function resolveExecutionChatConfig(
  providerCollection: ModelProviderCollectionApi,
  inputChatConfig: ChatConfig,
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs'>,
  selection: ExecutionModelSelection
): ChatConfig {
  const requestProvider = selection.provider
  const requestModel = selection.model?.trim() ?? ''
  const provider = requestProvider ?? inputChatConfig.provider
  const protocol = desktopProviderProtocol(provider)
  const preset = providerCollection.listPresets().find((entry) => entry.id === protocol)
  if (!preset || !isDesktopModelProviderPresetSupported(preset))
    throw userFacingError('VALIDATION', '模型供应商不在当前产品目录中，请重新选择。', {
      key: 'errors.model.providerUnsupported',
    })

  if (selection.requireExactModel) {
    if (!requestProvider || !requestModel) {
      throw new AppError('VALIDATION', '精确模型执行必须同时指定 provider 和 model。')
    }
    const resolution = providerCollection.resolveModelSelection(protocol, requestModel)
    const declaredScriptModel = providerCollection
      .requireOperationalManifest(protocol)
      .providerScript?.models.find((model) => model.id === requestModel)
    if (
      resolution.didFallback ||
      resolution.model !== requestModel ||
      isFalse(declaredScriptModel?.available)
    ) {
      throw new AppError('VALIDATION', `指定模型 ${requestProvider}/${requestModel} 不可用。`)
    }
  }

  if (provider === inputChatConfig.provider)
    return { provider, model: requestModel || inputChatConfig.model }

  const runtimeConfig = systemConfig.providerRuntimeConfigs.find(
    (item) => item.provider === provider
  )
  return {
    provider,
    model:
      requestModel ||
      providerCollection.resolveModel(protocol, runtimeConfig?.defaultModel || undefined),
  }
}

/** 在进入协议适配器时只交付选中连接的凭据；失效选择不能回落到同协议的其它连接。 */
export async function resolveExecutionModelRuntime(
  resolver: Pick<AgentModelResolverApi, 'resolve'>,
  selection: ModelSelection,
  system: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>,
  signal?: AbortSignal
): Promise<ResolvedAgentModelRuntime> {
  const protocol = desktopProviderProtocol(selection.provider)
  if (protocol === selection.provider) return resolver.resolve(selection, system, signal)
  const row = system.providerRuntimeConfigs.find((item) => item.provider === selection.provider)
  if (!row?.enabled || !row.apiKey.trim() || !row.baseURL.trim())
    throw userFacingError('VALIDATION', 'Unavailable model connection', {
      key: 'errors.model.providerUnsupported',
    })
  const resolved = await resolver.resolve(
    { ...selection, provider: protocol },
    { openRouter: system.openRouter, providerRuntimeConfigs: [{ ...row, provider: protocol }] },
    signal
  )
  return { ...resolved, providerId: selection.provider }
}

export function createExecutionChatConfigResolver(
  providerCollection: ModelProviderCollectionApi
): ExecutionChatConfigResolver {
  return (chatConfig, systemConfig, selection) =>
    resolveExecutionChatConfig(providerCollection, chatConfig, systemConfig, selection)
}
