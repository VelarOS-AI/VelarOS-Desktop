import type { ContextDistiller, ContextDistillInput, ContextRecord } from '@velaros-ai/agent'
import { isArray, isEmpty, isRecord, isString, toOptional, truncate } from '@velaros-ai/core'
import { logRuntime } from '@velaros-ai/core/logger'
import type { AgentModelResolver } from '@velaros-ai/model'
import { ModelRequestClient } from '@velaros-ai/model'

import type { ConfigService } from '../../config/Service'
import { resolveBackgroundModelRuntime } from '../../model/AuxiliaryModelRuntime'

const log = logRuntime.tag('ContextDistillerWiring')

/** 单条消息进摘要输入的**下限**额度（逐字沿用 v1 `MaxPerMessageChars`）。 */
const MinPerMessageChars = 2_400

/**
 * velar 官方服务商下蒸馏跑哪个内部型号。
 *
 * `background` 而不是 `fast`：蒸馏是**离线**跑的（回合永远不等它），换延迟换质量是划算的；
 * 与会话转交简报同档——两者都是"慢一点没关系，写砸了很要命"的后台写作任务。
 */
const VelarDistillModel = 'velar/background'

const DistillSystemPrompt = [
  '你是上下文蒸馏器。把下面这段较早的对话历史压成简洁、忠实的摘要，供后续轮次替代原文使用。',
  '只输出摘要正文本身：不要标题、不要前言、不要 Markdown 代码块、不要 JSON。',
  '按当前任务目标做取舍：只保留对"继续做这件事"有用的事实与结论；',
  '不要复述寒暄、不要臆造、不要给出新的执行建议、不要评论这段历史本身。',
  '「必须保留的锚点」里的每一项都必须在正文中**逐字**出现（一字不改，不要翻译、不要改写、不要省略路径中的任何一段）；做不到就宁可少写别的。',
  '务必精炼：宁可短，不可注水。',
].join('\n')

interface DesktopContextDistillerOptions {
  configService: ConfigService
  modelResolver: AgentModelResolver
  modelRequestService?: ModelRequestClient
}

/**
 * Desktop 的 I2 蒸馏器实现（上下文治理 v2 · B2）。
 *
 * ## 模型解析：为什么复用 `contextSummarizer` 这项设置
 * 它就是"上下文语义压缩摘要模型"，v1 时代已经在设置页存在。v1 的实际接线里这项配置**从未被
 * 读到过**（`createSemanticHistorySummarizer` 一直没传 `resolveCandidate`，所以摘要恒用主模型），
 * 它是个一直挂着的空设置。B2 把它接活，而不是新开一项 `auxiliaryModels.contextDistill`——
 * 同一件事有两处设置，用户改了不生效的那处就是下一个 bug。
 *
 * ## 回落决策链（从被删的 `resolveSummarizerLanguageModel` 取回）
 * 设置页指定了可用的服务商+模型就用之；**缺密钥 / 解析回退到服务商池 / 解析异常一律自动回落
 * 主聊天模型**，而不是拒绝蒸馏。理由在 v1 就成立、在 v2 更成立：蒸馏是后台任务，让它因为一项
 * 没配好的可选设置而整条哑掉，等于把一个设置项变成一个静默的功能开关。真正"没有模型可用"的
 * 情况由 `modelResolver.resolve` 抛错兜底，此时调度器判失败并回落 I1 骨架——治理链路不中断。
 *
 * ## 与 v1 的两处实质差异
 *  - **不再要标题**。v1 的摘要器顺带生成会话标题（`{"title","summary"}`），那是压缩管线自己
 *    的副业；v2 的端口契约只返回摘要正文，标题归会话域。
 *  - **锚点在提示词里明示**。v1 只在事后校验锚点（模型已经把路径丢了才发现），v2 把
 *    `requiredAnchors` 直接写进请求，事前约束 + 事后验证两道都在。
 */
export function createDesktopContextDistiller(
  options: DesktopContextDistillerOptions
): ContextDistiller {
  const modelRequestService = options.modelRequestService ?? new ModelRequestClient()

  return async (input: ContextDistillInput): Promise<string> => {
    const { configService } = options
    const systemConfig = configService.systemConfig
    const runtime = await resolveBackgroundModelRuntime({
      // `main` 档 = 显式要求用主对话模型，跳过设置页的辅助模型选择。
      selection: input.mode === 'main' ? null : systemConfig.contextSummarizer,
      chatConfig: configService.chatConfig,
      systemConfig,
      modelResolver: options.modelResolver,
      providerCollection: configService.modelProviders,
      velarModel: input.mode === 'main' ? null : VelarDistillModel,
      label: 'contextDistill',
    })

    const startedAt = Date.now()
    const text = await modelRequestService.generateText({
      endpoint: 'agent.context-semantic-summary',
      model: runtime.provider(runtime.model, withSessionRuntimeContext(runtime, input.sessionId)),
      system: DistillSystemPrompt,
      prompt: buildDistillPrompt(input),
      abortSignal: toOptional(input.signal),
      // 4 字符 1 token 是全链路统一的估算口径；给两倍余量，宁可让模型写完也不要半截产物
      // ——半截产物必然缺锚点，等于白花这一跳。
      maxOutputTokens: Math.max(256, Math.ceil((input.targetChars / 4) * 2)),
      modelRequestOptions: runtime.modelRequestOptions,
    })

    log.info('context distill completed', {
      sessionId: input.sessionId,
      mode: input.mode,
      provider: runtime.providerId,
      model: runtime.model,
      members: input.members.length,
      requiredAnchors: input.requiredAnchors.length,
      outputChars: text.length,
      durationMs: Date.now() - startedAt,
    })
    return text
  }
}

function withSessionRuntimeContext(
  runtime: { modelRequestOptions?: { runtimeContext?: Record<string, unknown> } },
  sessionId: Nullable<string>
): NonNullable<typeof runtime.modelRequestOptions> {
  return {
    ...(runtime.modelRequestOptions ?? {}),
    runtimeContext: { ...(runtime.modelRequestOptions?.runtimeContext ?? {}), sessionId },
  }
}

/**
 * 蒸馏请求正文：目标 → 必须保留的锚点 → 待压缩的历史。
 *
 * 顺序是有意的：目标在最前（条件化压缩的条件），锚点紧随（约束），历史在最后（素材）。
 *
 * 单条消息的预览额度**从规划期的 `maxInputChars` 按成员数摊下来**（不低于 v1 的 2400）：写死
 * 一个 per-message 常量会让两套预算互不知情——规划期按 48K 切好的一段，进 prompt 时可能只剩
 * 不到 5%，模型于是在没看过的内容上写摘要，还被要求逐字保留它没见过的锚点（审计 V14）。
 */
function buildDistillPrompt(input: ContextDistillInput): string {
  const sections: string[] = []
  if (input.goalHint) sections.push(`当前任务目标：\n${input.goalHint}`)
  if (!isEmpty(input.requiredAnchors)) {
    sections.push(
      `必须逐字保留的锚点（每一项都要在正文里原样出现）：\n${input.requiredAnchors
        .map((anchor) => `- ${anchor}`)
        .join('\n')}`
    )
  }
  sections.push(`正文上限：约 ${input.targetChars} 个字符。`)
  const perMemberChars = resolvePerMemberChars(input)
  sections.push(
    `待压缩的较早历史：\n${input.members
      .map((member) => serializeMember(member, perMemberChars))
      .join('\n')}`
  )
  return sections.join('\n\n')
}

function resolvePerMemberChars(input: ContextDistillInput): number {
  const members = Math.max(1, input.members.length)
  return Math.max(MinPerMessageChars, Math.floor(input.maxInputChars / members))
}

function serializeMember(member: ContextRecord, maxChars: number): string {
  const content = member.message?.content
  const text = isString(content) ? content : readTextParts(content)
  return `[${member.kind}] ${truncate(text, maxChars)}`
}

function readTextParts(content: unknown): string {
  if (!isArray(content)) return ''

  return content
    .map((part) => (isRecord(part) && isString(part.text) ? part.text : ''))
    .filter(Boolean)
    .join('\n')
}
