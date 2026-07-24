/**
 * 语义摘要回调的共享构造器（多级压缩第二级）。
 *
 * SoloLoop 与 QueryLoop 这段「解析摘要模型 + 注入会话级 runtimeContext + 调 summarizeOlderHistory」
 * 曾是近逐字复制的两份：同一 summarizer 解析、同一 sessionId runtimeContext 双取模路径（主模型 +
 * fallback 摘要模型）展开链。唯一真实差异是底层 resolveRoleRuntime 的入参形态——由
 * resolveConfiguredRuntime 回调消化。抽到本模块后两条循环逐字节共用同一决策链。
 */

import type { LanguageModel } from 'ai'

import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ContextSummarizerConfig,
  ModelRequestOptions,
} from '@velaros/core/types'

import {
  resolveSummarizerLanguageModel,
  summarizeOlderHistory,
  type SummarizerCandidateRuntime,
} from './ContextSemanticSummarizer'
import type { SemanticHistorySummarizeFn } from './LoopHistory'

/**
 * 把当前会话 id 合并进模型请求的 runtimeContext（仅本次执行内有效，不转发给厂商）。
 * 语义摘要器的主模型与 fallback 摘要模型两条取模路径共用此拼装，避免双份 runtimeContext 展开链。
 */
function withSessionRuntimeContext(
  options: LooseOptional<ModelRequestOptions>,
  sessionId?: string
): ModelRequestOptions {
  return {
    ...(options ?? {}),
    runtimeContext: {
      ...(options?.runtimeContext ?? {}),
      sessionId,
    },
  }
}

/** 摘要器实际读取的角色运行时子面（SoloLoop/QueryLoop 的角色运行时同构最小子集）。 */
interface SemanticSummarizerRoleRuntime {
  provider: (modelId: string, options?: ModelRequestOptions) => LanguageModel
  model: string
  modelRequestOptions?: ModelRequestOptions
}

interface CreateSemanticHistorySummarizerInput {
  /** 已解析的角色运行时（主对话/子 Agent 模型）。 */
  roleRuntime: SemanticSummarizerRoleRuntime
  /** 本次执行会话 id；注入进模型请求 runtimeContext（不转发厂商）。 */
  sessionId?: string
  /** 设置页配置的摘要模型；缺省/为 chat-config/空模型时直接用主模型。 */
  summarizer: LooseOptional<ContextSummarizerConfig>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  /**
   * 解析设置页指定摘要服务商 + 模型的回调（各 loop 的 resolveRoleRuntime 入参形态不同，由此消化差异）。
   * 返回原始运行时；sessionId runtimeContext 注入由本构造器统一完成，回调无需处理。
   */
  resolveConfiguredRuntime: (target: {
    provider: ChatProviderId
    model: string
    apiKey: string
    baseURL: string
  }) => Promise<SummarizerCandidateRuntime>
  log: { warn(message: string, payload?: unknown): void }
}

/**
 * 构造语义摘要回调。行为与旧的 SoloLoop/QueryLoop 内联版逐字节等价：
 * - 主模型：`roleRuntime.provider(model, withSessionRuntimeContext(options, sessionId))`；
 * - fallback 解析：`resolveConfiguredRuntime` 结果统一包一层 sessionId runtimeContext；
 * - 外层 summarizeOlderHistory 仍用未注入 sessionId 的原始 `roleRuntime.modelRequestOptions`。
 */
function createSemanticHistorySummarizer(
  input: CreateSemanticHistorySummarizerInput
): SemanticHistorySummarizeFn {
  const { roleRuntime, sessionId } = input
  return async (summaryInput) =>
    summarizeOlderHistory({
      model: await resolveSummarizerLanguageModel({
        mainModel: () =>
          roleRuntime.provider(
            roleRuntime.model,
            withSessionRuntimeContext(roleRuntime.modelRequestOptions, sessionId)
          ),
        summarizer: input.summarizer,
        providerRuntimeConfigs: input.providerRuntimeConfigs,
        resolveConfigured: async (target) => {
          const resolved = await input.resolveConfiguredRuntime(target)
          return {
            ...resolved,
            modelRequestOptions: withSessionRuntimeContext(
              resolved.modelRequestOptions,
              sessionId
            ),
          }
        },
        log: input.log,
      }),
      olderMessages: summaryInput.olderMessages,
      ruleSummary: summaryInput.ruleSummary,
      summaryGuidance: summaryInput.summaryGuidance,
      targetChars: summaryInput.targetChars,
      signal: summaryInput.signal,
      modelRequestOptions: roleRuntime.modelRequestOptions,
    })
}

export { createSemanticHistorySummarizer, withSessionRuntimeContext }
export type { CreateSemanticHistorySummarizerInput, SemanticSummarizerRoleRuntime }
