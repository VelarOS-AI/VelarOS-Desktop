import { userFacingError } from '@shared/errors/UserFacingError'
import type {
  AgentModelResolverApi,
  ModelProviderCollectionApi,
  ThinkingDepth,
} from '@velaros-ai/model'

import type { AuxiliaryModelTaskId } from '@velaros/ipc'
import { isDesktopAuxiliaryModelConfigured } from '@shared/model/DesktopModelCatalog'
import type { SystemConfig } from '@velaros/ipc'

type ResolvedAuxiliaryModelRuntime = Awaited<ReturnType<AgentModelResolverApi['resolve']>>

interface ResolveAuxiliaryModelRuntimeInput {
  taskId: AuxiliaryModelTaskId
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter' | 'auxiliaryModels'>
  modelResolver: AgentModelResolverApi
  providerCollection: ModelProviderCollectionApi
  signal?: AbortSignal
  thinkingDepth?: LooseOptional<ThinkingDepth>
}

/** 辅助任务同时满足明确模型配置与功能开关时才执行。 */
function isAuxiliaryModelTaskEnabled(
  systemConfig: ResolveAuxiliaryModelRuntimeInput['systemConfig'],
  taskId: AuxiliaryModelTaskId
): boolean {
  const selection = systemConfig.auxiliaryModels?.[taskId]
  return (
    isDesktopAuxiliaryModelConfigured(selection) &&
    (!('enabled' in selection) || selection.enabled === true)
  )
}

/** 解析明确配置的辅助模型；未配置或关闭时拒绝执行，配置失败由当前任务处理。 */
function resolveAuxiliaryModelRuntime({
  taskId,
  systemConfig,
  modelResolver,
  providerCollection,
  thinkingDepth,
  signal,
}: ResolveAuxiliaryModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  const selection = systemConfig.auxiliaryModels[taskId]
  if (
    !isDesktopAuxiliaryModelConfigured(selection) ||
    !isAuxiliaryModelTaskEnabled(systemConfig, taskId)
  )
    return Promise.reject(
      userFacingError('VALIDATION', `辅助任务「${taskId}」尚未配置模型或已关闭。`, {
        key: 'errors.model.auxiliaryUnavailable',
      })
    )

  const providerRuntime =
    providerCollection.findRuntimeConfig(systemConfig.providerRuntimeConfigs, selection.provider) ??
    providerCollection.getDefaultRuntimeConfig(selection.provider)
  return modelResolver.resolve(
    {
      provider: selection.provider,
      model: selection.model,
      apiKey: providerRuntime.apiKey,
      baseURL: providerRuntime.baseURL,
      thinkingDepth,
    },
    systemConfig,
    signal
  )
}

export { isAuxiliaryModelTaskEnabled, resolveAuxiliaryModelRuntime }
