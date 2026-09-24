import type { ScriptExecutionBlock, TextBlock } from '@velaros/ipc/protocol'
import { isBlank, isNonBlankString, toOptional } from '@velaros-ai/core'
import type { ScriptExecutionBlock as ConversationScriptExecutionBlock } from '@velaros-ai/ui/conversation/contracts'

import type { ProductConversationContentBlock } from '@shared/conversation/ProductConversation'

/** 旁白够短才当标题：一段、不超过这么多字；更长的旁白照常作为正文显示。 */
const NarrationTitleMaxChars = 80

interface ScriptNarrations {
  /** 收进脚本卡标题、不再单独显示的正文块。 */
  folded: ReadonlySet<ProductConversationContentBlock>
  narrations: ReadonlyMap<ScriptExecutionBlock, string>
}

/**
 * 一条消息里，每个回合的第一张脚本卡拿这一回合够短的旁白当标题（模型写在脚本前的那句
 * 「先查一下…」本来就是在说这一步做什么），旁白随之从正文隐去，避免同一句话出现两次。
 */
export function foldScriptNarrations(
  blocks: readonly ProductConversationContentBlock[]
): ScriptNarrations {
  const folded = new Set<ProductConversationContentBlock>()
  const narrations = new Map<ScriptExecutionBlock, string>()
  const narratedTurns = new Set<string>()
  for (const block of blocks) {
    if (block.type !== 'script-execution' || narratedTurns.has(block.turnId)) continue
    const narration = blocks.find(
      (item): item is TextBlock => item.type === 'text' && item.turnId === block.turnId
    )
    const sentence = narration ? toTitleSentence(narration.text) : null
    if (!narration || !sentence) continue
    folded.add(narration)
    narratedTurns.add(block.turnId)
    narrations.set(block, sentence)
  }
  return { folded, narrations }
}

/** 标题依次取：本回合旁白、脚本首行注释；都没有就留空，由界面按模块与操作兜底。 */
export function projectScriptExecutionBlockForUi(
  block: ScriptExecutionBlock,
  narration?: string
): ConversationScriptExecutionBlock {
  return {
    type: 'script-execution',
    id: block.id,
    title: narration ?? readLeadingComment(block.source) ?? '',
    status: block.status,
    source: block.source,
    sourceTruncated: block.sourceTruncated,
    modules: [...new Set(block.calls.map((call) => call.module))],
    calls: block.calls,
    error: toOptional(block.error),
  }
}

/** 标题按纯文本显示：去掉行内代码的反引号，折叠空白；模型偶尔在脚本前后各写一遍同一句，只留一遍。 */
function toTitleSentence(text: string): Nullable<string> {
  const plain = text.replace(/`([^`]+)`/gu, '$1').trim()
  if (isBlank(plain) || plain.includes('\n\n')) return null
  const lines = new Set(plain.split('\n').map((line) => line.replace(/\s+/gu, ' ').trim()))
  const sentence = [...lines].filter(Boolean).join(' ')
  return sentence.length > NarrationTitleMaxChars ? null : sentence
}

function readLeadingComment(source: string): Nullable<string> {
  const first = source.split('\n').find((line) => !isBlank(line))
  const comment = first ? /^\s*\/\/\s*(.+)$/u.exec(first)?.[1]?.trim() : undefined
  return isNonBlankString(comment) ? comment : null
}
