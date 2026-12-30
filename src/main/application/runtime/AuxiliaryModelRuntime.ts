import type { ChatConfig, SystemConfig } from '@velaros/ipc'

import type { AgentModelResolverApi } from '@velaros-ai/velaros/model'

import { isDesktopAuxiliaryModelConfigured } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'

import {
  type ExecutionChatConfigResolver,
  resolveExecutionModelRuntime,
} from '../../domain/rules/ModelExecutionChatConfig'

type ResolvedAuxiliaryModelRuntime = Awaited<ReturnType<AgentModelResolverApi['resolve']>>

interface ResolveAuxiliaryModelRuntimeInput {
  chatConfig: ChatConfig
  selection: Partial<Pick<ChatConfig, 'provider' | 'model'>>
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter' | 'auxiliaryModel'>
  modelResolver: Pick<AgentModelResolverApi, 'resolve'>
  selectModel: ExecutionChatConfigResolver
  signal?: AbortSignal
}

/** 配置文件的完整覆盖优先，缺省沿用当前会话选择及聊天的凭据解析路径。 */
export function resolveAuxiliaryModelRuntime({
  chatConfig,
  selection,
  systemConfig,
  modelResolver,
  selectModel,
  signal,
}: ResolveAuxiliaryModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  const override = systemConfig.auxiliaryModel
  if (!override.enabled)
    return Promise.reject(
      userFacingError('VALIDATION', 'Assistant model is disabled.', {
        key: 'errors.model.auxiliaryUnavailable',
      })
    )
  const selected = selectModel(
    chatConfig,
    systemConfig,
    isDesktopAuxiliaryModelConfigured(override) ? override : selection
  )
  return resolveExecutionModelRuntime(
    modelResolver,
    {
      ...selected,
      reasoningLevel:
        override.reasoningLevel && override.reasoningLevel !== 'auto'
          ? override.reasoningLevel
          : 'low',
    },
    systemConfig,
    signal
  )
}
