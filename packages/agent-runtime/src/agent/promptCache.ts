import type { ModelMessage } from 'ai'

/**
 * 系统提示词「稳定层」打缓存断点的最小体量（字符数）。
 *
 * 缓存命中的累计前缀是「工具 + 稳定系统层」，工具块通常已远超最小可缓存体量，所以这里只需
 * 保证稳定层本身不至于过小（约 500 token）即可，避免对极小提示词（如 tiny 档）做无谓标记。
 */
const PromptCacheMinStableSystemChars = 2000

/**
 * 系统提示词的下发形态。
 *
 * - `system`：未启用缓存断点时，按原样作为顶层 system 字符串下发（行为与历史完全一致）。
 * - `leadingMessages`：启用缓存断点时，把系统提示词拆成「稳定块 + 动态块」两条 system 消息
 *   前置到 messages 头部；顶层 system 置空。AI SDK 里顶层 system 等价于一条前置 system 消息，
 *   故二者对各供应方语义一致。
 */
interface SystemPromptDelivery {
  system?: string
  leadingMessages: ModelMessage[]
}

/**
 * 把系统提示词拆成「可缓存的稳定前缀」与「逐轮变化的动态后缀」两块下发，并在稳定块上挂
 * Anthropic 提示词缓存断点。
 *
 * 背景：系统提示词已在上游按稳定层 / 动态层组装，`stableCutoff` 是二者在字符串中的分界偏移。
 * Anthropic 缓存是严格前缀式（工具 → 系统 → 消息），把稳定层单独成块并打断点后，多轮循环里
 * 即便动态层逐轮变化，「工具 + 稳定系统层」前缀仍可命中缓存，显著省 token 与首字延迟。
 *
 * 安全性：缓存标记挂在 `providerOptions.anthropic` 命名空间下，非 Anthropic 供应方忽略；
 * 顶层 system 与前置 system 消息语义等价，故非缓存路径行为不变。`stableCutoff` 缺失、越界或
 * 稳定块过小时，直接退回原样的顶层 system 下发。
 */
export function buildSystemPromptDelivery(
  systemPrompt: string,
  stableCutoff: LooseOptional<number>
): SystemPromptDelivery {
  if (!isPositiveNumber(stableCutoff)) {
    return { system: systemPrompt, leadingMessages: [] }
  }

  const cutoff = Math.min(Math.floor(stableCutoff), systemPrompt.length)
  const stablePart = systemPrompt.slice(0, cutoff)
  const dynamicPart = systemPrompt.slice(cutoff)

  if (stablePart.length < PromptCacheMinStableSystemChars) {
    return { system: systemPrompt, leadingMessages: [] }
  }

  const leadingMessages: ModelMessage[] = [
    {
      role: 'system',
      content: stablePart,
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    },
  ]
  if (!dynamicPart.isEmpty) {
    leadingMessages.push({ role: 'system', content: dynamicPart })
  }

  return { leadingMessages }
}

export { PromptCacheMinStableSystemChars }
