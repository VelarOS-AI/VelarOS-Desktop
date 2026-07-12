import {
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import { logRuntime } from '@velaros/core/logger'
import type {
  AuxiliaryModelTaskId,
  ChatConfig,
  SystemConfig,
  ThinkingDepth,
} from '@velaros/core/types'
import { findProviderRuntimeConfig } from '@velaros/core/utils/ProviderRuntimeAvailability'
import type { AgentModelResolver } from '@velaros/model-runtime'

type ResolvedAuxiliaryModelRuntime = Awaited<ReturnType<AgentModelResolver['resolve']>>

interface ResolveAuxiliaryModelRuntimeInput {
  taskId: AuxiliaryModelTaskId
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter' | 'auxiliaryModels'>
  modelResolver: AgentModelResolver
  thinkingDepth?: LooseOptional<ThinkingDepth>
}

const log = logRuntime.tag('AuxiliaryModelRuntime')

const VelarAuxiliaryModelByTask: Record<AuxiliaryModelTaskId, string> = {
  thinkingTranslation: 'velar/fast',
  gitCommitMessage: 'velar/fast',
  memoryPageChat: 'velar/chat',
  memoryChatDraft: 'velar/fast',
  memoryCuration: 'velar/background',
  memoryRelevance: 'velar/fast',
  subAgentGuidanceRelay: 'velar/fast',
  sessionHandoffBrief: 'velar/background',
  editorTabCompletion: 'velar/fast',
}

function withVelarTaskModel(chatConfig: ChatConfig, taskId: AuxiliaryModelTaskId): ChatConfig {
  return chatConfig.provider === 'velar'
    ? { ...chatConfig, model: VelarAuxiliaryModelByTask[taskId] }
    : chatConfig
}

/**
 * 解析后台辅助任务的模型。
 *
 * 默认复用主聊天模型；当设置页给某个任务指定 provider/model 时，用该配置尝试解析。
 * 指定配置不可用时回退主聊天模型，避免后台小任务阻断主工作流。
 */
async function resolveAuxiliaryModelRuntime({
  taskId,
  chatConfig,
  systemConfig,
  modelResolver,
  thinkingDepth,
}: ResolveAuxiliaryModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  const taskConfig = systemConfig.auxiliaryModels?.[taskId]
  if (!taskConfig || taskConfig.provider === 'chat-config')
    return modelResolver.resolve(
      { ...withVelarTaskModel(chatConfig, taskId), thinkingDepth },
      systemConfig
    )

  const providerRuntime =
    findProviderRuntimeConfig(systemConfig.providerRuntimeConfigs, taskConfig.provider) ??
    getDefaultProviderRuntimeConfig(taskConfig.provider)
  const configuredChatConfig: ChatConfig = {
    ...chatConfig,
    provider: taskConfig.provider,
    model: getResolvedProviderModel(
      taskConfig.provider,
      taskConfig.model || providerRuntime.defaultModel || undefined
    ),
    apiKey: providerRuntime.apiKey,
    baseURL: providerRuntime.baseURL,
  }
  const routedChatConfig = withVelarTaskModel(configuredChatConfig, taskId)

  try {
    return await modelResolver.resolve({ ...routedChatConfig, thinkingDepth }, systemConfig)
  } catch (error) {
    log.debug('auxiliary model unavailable; falling back to chat config', {
      taskId,
      provider: taskConfig.provider,
      model: taskConfig.model,
      error: error instanceof Error ? error.message : String(error),
    })
    return modelResolver.resolve(
      { ...withVelarTaskModel(chatConfig, taskId), thinkingDepth },
      systemConfig
    )
  }
}

export { resolveAuxiliaryModelRuntime }
export type { ResolveAuxiliaryModelRuntimeInput }
