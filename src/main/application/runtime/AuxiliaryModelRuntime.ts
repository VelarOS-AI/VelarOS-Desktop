import type {
  AuxiliaryModelTaskId,
  ChatConfig,
  ChatTranslateThinkingRequest,
  SystemConfig,
} from '@velaros/ipc'

import type { AgentModelResolverApi } from '@velaros-ai/velaros/model'

import { isDesktopAuxiliaryModelConfigured } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'

import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'

type ResolvedAuxiliaryModelRuntime = Awaited<ReturnType<AgentModelResolverApi['resolve']>>

interface ResolveAuxiliaryModelRuntimeInput {
  taskId: AuxiliaryModelTaskId
  chatConfig: ChatConfig
  selection: Pick<ChatTranslateThinkingRequest, 'provider' | 'model'>
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter' | 'auxiliaryModels'>
  modelResolver: Pick<AgentModelResolverApi, 'resolve'>
  selectModel: ExecutionChatConfigResolver
  signal?: AbortSignal
}

/** 配置文件的完整覆盖优先，缺省沿用当前会话选择及聊天的凭据解析路径。 */
export function resolveAuxiliaryModelRuntime({
  taskId,
  chatConfig,
  selection,
  systemConfig,
  modelResolver,
  selectModel,
  signal,
}: ResolveAuxiliaryModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  const override = systemConfig.auxiliaryModels[taskId]
  if (!override.enabled)
    return Promise.reject(
      userFacingError('VALIDATION', `辅助任务「${taskId}」已关闭。`, {
        key: 'errors.model.auxiliaryUnavailable',
      })
    )
  const selected = selectModel(
    chatConfig,
    systemConfig,
    isDesktopAuxiliaryModelConfigured(override) ? override : selection
  )
  return modelResolver.resolve({ ...selected, reasoningLevel: 'low' }, systemConfig, signal)
}
