/**
 * 语义级历史摘要器（多级压缩的第二级）。
 *
 * 规则式压缩（compaction.ts）靠关键词/预览抽取，足够快且零成本，是第一级回收；
 * 但它对“极隐式的决策、跨轮因果”可能漏抓。本模块提供第二级：用一次轻量模型调用，
 * 把较老历史压成更准确的结构化语义摘要。
 *
 * 成本纪律：这一级**只在规则压缩仍压不到目标、或缺页降级到该档时**才触发，
 * 不是每轮都调；且喂给摘要模型的输入本身做了字节上限截断，避免“为压缩反而又超限”。
 *
 * 解耦：本模块只依赖 AI SDK 的 generateText 与一个已解析好的 LanguageModel，
 * 不感知 provider 解析 / 角色 / 工具——由调用方（SoloLoop/QueryLoop）用其已解析的
 * provider 现场构造 LanguageModel 后注入。
 */

import { generateText, type LanguageModel, type ModelMessage } from 'ai'

import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ContextSummarizerConfig,
  ModelRequestOptions,
} from '@velaros/core/types'

const log = logRuntime.tag('ContextSemanticSummarizer')

/** 喂给摘要模型的历史输入字节上限，避免摘要请求本身过大。 */
const MaxSummarizerInputChars = 48_000
/** 单条消息序列化预览上限。 */
const MaxPerMessageChars = 2_400

interface SemanticSummaryRequest {
  model: LanguageModel
  /** 待折叠的较老历史消息。 */
  olderMessages: ModelMessage[]
  /** 规则式压缩产出的结构化摘要，作为种子/兜底。 */
  ruleSummary: Nullable<string>
  /** 期望摘要正文字符上限（用于约束输出长度）。 */
  targetChars: number
  signal?: LooseOptional<AbortSignal>
}

const SummarizerSystemPrompt = [
  '你是上下文压缩器。把下面“较早的对话历史”压成简洁、忠实的结构化摘要，',
  '供后续轮次作为被移除历史的权威上下文。严格按以下分区输出（无内容的分区可省略）：',
  '目标 / 关键决策 / 涉及文件或模块 / 待解决问题 / 验证状态 / 进展。',
  '只保留对“继续当前任务”有用的事实锚点；不要复述寒暄、不要臆造、不要给出新的执行建议。',
  '务必精炼。',
].join('\n')

function serializeMessageForSummary(message: ModelMessage): string {
  const { role } = message
  const content = message.content
  let text: string
  if (isString(content)) {
    text = content
  } else {
    try {
      text = JSON.stringify(content)
    } catch {
      // arch-guard:silent-catch-ok 序列化兜底：content 含循环引用时回落 String()，本就是降级路径无需上报
      text = String(content)
    }
  }

  return `[${role}] ${text.truncate(MaxPerMessageChars)}`
}

/** 把较老消息序列化为有界文本（从最近的较老消息往前取，直到字节预算用尽）。 */
function buildSummarizerInput(olderMessages: ModelMessage[], ruleSummary: Nullable<string>): string {
  const blocks: string[] = []
  let used = 0
  // 从尾部（更接近当前）往前收集，优先保留更相关的较老内容。
  for (let index = olderMessages.length - 1; index >= 0; index -= 1) {
    const block = serializeMessageForSummary(olderMessages[index])
    if (used + block.length > MaxSummarizerInputChars && !blocks.isEmpty) {
      break
    }
    blocks.unshift(block)
    used += block.length
  }

  const sections: string[] = []
  if (isPresent(ruleSummary) && !ruleSummary.isBlank) {
    sections.push(`已有规则摘要（作为种子，可纠正/补全）：\n${ruleSummary}`)
  }
  sections.push(`较早的对话历史：\n${blocks.join('\n')}`)
  return sections.join('\n\n')
}

/**
 * 生成语义摘要正文（不含 marker/说明前缀，由调用方包裹）。
 * 失败、被中断或产出为空时返回 null，调用方回落规则摘要。
 */
async function summarizeOlderHistory(
  request: SemanticSummaryRequest
): Promise<Nullable<string>> {
  if (request.olderMessages.isEmpty) {
    return null
  }

  try {
    const result = await generateText({
      model: request.model,
      system: SummarizerSystemPrompt,
      prompt: buildSummarizerInput(request.olderMessages, request.ruleSummary),
      abortSignal: toOptional(request.signal),
      maxOutputTokens: Math.max(256, Math.ceil(request.targetChars / 3)),
    })
    const text = result.text.trim()
    if (text.isBlank) {
      return null
    }

    return text.truncate(Math.max(256, request.targetChars))
  } catch (error) {
    log.warn('语义摘要调用失败，回落规则摘要', { error: String(error) })
    return null
  }
}

/** 解析候选摘要模型运行时（与 SoloLoop/QueryLoop 的角色运行时同构的最小子集）。 */
interface SummarizerCandidateRuntime {
  provider: (modelId: string, options?: ModelRequestOptions) => LanguageModel
  model: string
  modelRequestOptions?: ModelRequestOptions
  resolutionSource: 'provider-pool' | 'chat-config'
}

interface ResolveSummarizerModelInput {
  /** 兜底：主对话/子 Agent 模型。 */
  mainModel: () => LanguageModel
  /** 设置页配置的摘要模型；缺省/为 chat-config/空模型时直接用主模型。 */
  summarizer: LooseOptional<ContextSummarizerConfig>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  /** 由调用方注入的"解析指定服务商+模型"回调（各 loop 的 resolveRoleRuntime 形态不同）。 */
  resolveConfigured: (target: {
    provider: ChatProviderId
    model: string
    apiKey: string
    baseURL: string
  }) => Promise<SummarizerCandidateRuntime>
  log: { warn(message: string, payload?: unknown): void }
}

/**
 * 解析语义摘要应使用的 LanguageModel：默认复用主模型；设置页指定了可用的摘要服务商+模型
 * 时改用之；缺密钥 / 解析回退到服务商池 / 解析异常时一律自动 fallback 回主模型。
 *
 * 抽到共享函数是因为 SoloLoop 与 QueryLoop 的这段 fallback 决策逻辑完全一致，
 * 只有底层 resolveRoleRuntime 的入参形态不同（由 resolveConfigured 回调消化差异）。
 */
async function resolveSummarizerLanguageModel(
  input: ResolveSummarizerModelInput
): Promise<LanguageModel> {
  const summarizer = toNullable(input.summarizer)
  if (!summarizer || summarizer.provider === 'chat-config' || summarizer.model.isBlank) {
    return input.mainModel()
  }

  const creds = input.providerRuntimeConfigs.find(
    (config) => config.provider === summarizer.provider
  )
  if (!creds || creds.apiKey.isBlank) {
    return input.mainModel()
  }

  try {
    const aux = await input.resolveConfigured({
      provider: summarizer.provider,
      model: summarizer.model,
      apiKey: creds.apiKey,
      baseURL: creds.baseURL,
    })
    if (aux.resolutionSource === 'provider-pool') {
      return input.mainModel()
    }

    return aux.provider(aux.model, aux.modelRequestOptions)
  } catch (error) {
    input.log.warn('summarizer model resolve failed; fallback to main model', {
      provider: summarizer.provider,
      model: summarizer.model,
      error: String(error),
    })
    return input.mainModel()
  }
}

export { MaxSummarizerInputChars, resolveSummarizerLanguageModel, summarizeOlderHistory }
export type { SemanticSummaryRequest, SummarizerCandidateRuntime }
