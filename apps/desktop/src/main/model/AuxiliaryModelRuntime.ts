import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'
import type {
  AgentModelResolver,
  ModelProviderCollection,
  ThinkingDepth,
} from '@velaros-ai/model'

import type { AuxiliaryModelProviderTarget, AuxiliaryModelTaskId } from '@velaros/ipc'
import { type ChatConfig, type SystemConfig } from '@velaros/ipc'

type ResolvedAuxiliaryModelRuntime = Awaited<ReturnType<AgentModelResolver['resolve']>>

interface ResolveAuxiliaryModelRuntimeInput {
  taskId: AuxiliaryModelTaskId
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter' | 'auxiliaryModels'>
  modelResolver: AgentModelResolver
  providerCollection: ModelProviderCollection
  thinkingDepth?: LooseOptional<ThinkingDepth>
}

/**
 * 一条"provider + model"的后台模型选择。
 *
 * 两类消费者的设置形状本来就一样（`auxiliaryModels` 任务项 / 独立的 `contextSummarizer`），
 * `'chat-config'` 在两边都表示"跟随主聊天模型"。
 */
interface BackgroundModelSelection {
  provider: AuxiliaryModelProviderTarget
  model: string
}

interface ResolveBackgroundModelRuntimeInput {
  /** 设置页选的 provider/model；缺席或 `chat-config` 即跟随主聊天模型。 */
  selection: LooseOptional<BackgroundModelSelection>
  chatConfig: ChatConfig
  systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  modelResolver: AgentModelResolver
  providerCollection: ModelProviderCollection
  thinkingDepth?: LooseOptional<ThinkingDepth>
  /** velar 官方服务商下该用哪个内部型号（如 `velar/fast`）；缺省则不改写型号。 */
  velarModel?: LooseOptional<string>
  /** 诊断标签（日志里区分是哪条后台链路在回退）。 */
  label: string
}

const log = logRuntime.tag('AuxiliaryModelRuntime')

const VelarAuxiliaryModelByTask: Record<AuxiliaryModelTaskId, string> = {
  thinkingTranslation: 'velar/fast',
  gitCommitMessage: 'velar/fast',
  subAgentGuidanceRelay: 'velar/fast',
  sessionHandoffBrief: 'velar/background',
  chatSuggestions: 'velar/background',
  webAgentDispatch: 'velar/background',
  editorTabCompletion: 'velar/fast',
}

function withVelarModel(chatConfig: ChatConfig, velarModel: LooseOptional<string>): ChatConfig {
  return chatConfig.provider === 'velar' && velarModel
    ? { ...chatConfig, model: velarModel }
    : chatConfig
}

/**
 * 后台模型解析的**唯一**决策链：设置页指定就用之，任何一步不可用一律回落主聊天模型。
 *
 * 抽成独立函数是因为消费者有两类：`auxiliaryModels` 任务注册表里的项（按 taskId 取配置），
 * 以及独立成一项设置的后台链路（上下文治理 v2 的 I2 蒸馏器读 `contextSummarizer`）。
 * 两边共用同一条回落语义——后台小任务**永远不该因为模型没配好而阻断主工作流**，
 * 各写一份的那一刻，两条链路的"缺密钥怎么办"就会开始漂。
 */
async function resolveBackgroundModelRuntime({
  selection,
  chatConfig,
  systemConfig,
  modelResolver,
  providerCollection,
  thinkingDepth,
  velarModel,
  label,
}: ResolveBackgroundModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  const fallback = async (): Promise<ResolvedAuxiliaryModelRuntime> =>
    modelResolver.resolve({ ...withVelarModel(chatConfig, velarModel), thinkingDepth }, systemConfig)

  if (!selection || !selection.provider || selection.provider === 'chat-config') return fallback()

  const providerRuntime =
    providerCollection.findRuntimeConfig(systemConfig.providerRuntimeConfigs, selection.provider) ??
    providerCollection.getDefaultRuntimeConfig(selection.provider)
  const configuredChatConfig: ChatConfig = {
    ...chatConfig,
    provider: selection.provider,
    model: providerCollection.resolveModel(
      selection.provider,
      selection.model || providerRuntime.defaultModel || undefined
    ),
    apiKey: providerRuntime.apiKey,
    baseURL: providerRuntime.baseURL,
  }

  try {
    return await modelResolver.resolve(
      { ...withVelarModel(configuredChatConfig, velarModel), thinkingDepth },
      systemConfig
    )
  } catch (error) {
    log.debug('background model unavailable; falling back to chat config', {
      label,
      provider: selection.provider,
      model: selection.model,
      error: AppError.getMessage(error),
    })
    return fallback()
  }
}

/**
 * 解析后台辅助任务的模型。
 *
 * 默认复用主聊天模型；当设置页给某个任务指定 provider/model 时，用该配置尝试解析。
 * 指定配置不可用时回退主聊天模型，避免后台小任务阻断主工作流。
 */
function resolveAuxiliaryModelRuntime({
  taskId,
  chatConfig,
  systemConfig,
  modelResolver,
  providerCollection,
  thinkingDepth,
}: ResolveAuxiliaryModelRuntimeInput): Promise<ResolvedAuxiliaryModelRuntime> {
  return resolveBackgroundModelRuntime({
    selection: systemConfig.auxiliaryModels?.[taskId],
    chatConfig,
    systemConfig,
    modelResolver,
    providerCollection,
    thinkingDepth,
    velarModel: VelarAuxiliaryModelByTask[taskId],
    label: taskId,
  })
}

export { resolveAuxiliaryModelRuntime, resolveBackgroundModelRuntime }
export type {
  BackgroundModelSelection,
  ResolveAuxiliaryModelRuntimeInput,
  ResolveBackgroundModelRuntimeInput,
  ResolvedAuxiliaryModelRuntime,
}
