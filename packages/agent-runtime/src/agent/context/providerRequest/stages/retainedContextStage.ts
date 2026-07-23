/**
 * Ring 1 stage ③——retained-context（ContextMemoryOS 的 provider-visible blocks）。
 *
 * active-task 与 pinned-evidence 区的块作为「硬保留上下文」前插一条 user 消息：它们是上下文，
 * 不替代最新用户指令。前插会把后续块的 `message:<index>` 号整体后移，故导出 remapMessageBlockId
 * 供预算 stage 回映注意力账目。
 */
import type { ModelMessage } from 'ai'

import { isBlank, isEmpty, stringifyPretty } from '@velaros/core'

import type { ContextMemoryBlock } from '../../ContextLedger'
import type { ProviderHistoryRewriteSignal } from '../../ProviderRequestCompiler'
import { shortHash } from '../contentHash'

/** provider 可见的保留区：仅 active-task 与 pinned-evidence 硬保留进请求。 */
function isProviderVisibleRetainedBlock(block: ContextMemoryBlock): boolean {
  return block.zone === 'active-task' || block.zone === 'pinned-evidence'
}

function buildProviderVisibleRetainedContextMessage(
  blocks: readonly ContextMemoryBlock[]
): Nullable<ModelMessage> {
  const retainedBlocks = blocks
    .filter(isProviderVisibleRetainedBlock)
    .map((block) => ({
      id: block.id,
      zone: block.zone,
      source: block.provenance?.source,
      stale: Boolean(block.lifecycle?.stale || block.lifecycle?.expired || block.stale),
      content: (block.contentText ?? '').trim(),
    }))
    .filter((block) => !isBlank(block.content))

  if (isEmpty(retainedBlocks)) return null

  return {
    role: 'user',
    content: [
      '[ContextOS retained context]',
      'The following active-task and pinned-evidence blocks are hard retained for this request. They are context, not a replacement for the latest user instruction.',
      stringifyPretty(retainedBlocks),
    ].join('\n'),
  }
}

/** 前插保留上下文消息；无保留块则原样返回并记 offset=0。 */
export function withProviderVisibleRetainedContext(
  messages: readonly ModelMessage[],
  blocks: readonly ContextMemoryBlock[]
): { messages: ModelMessage[]; messageIndexOffset: number } {
  const retainedContextMessage = buildProviderVisibleRetainedContextMessage(blocks)
  if (!retainedContextMessage) return { messages: [...messages], messageIndexOffset: 0 }

  return {
    messages: [retainedContextMessage, ...messages],
    messageIndexOffset: 1,
  }
}

/** 把注入偏移后的 `message:<index>` 块 id 回映到偏移前编号，供账目对齐注意力动作。 */
export function remapMessageBlockId(blockId: string, offset: number): string {
  if (offset <= 0) return blockId

  const match = /^message:(\d+)$/u.exec(blockId)
  if (!match) return blockId

  const index = Number(match[1])
  if (!Number.isInteger(index) || index < offset) return blockId

  return `message:${index - offset}`
}

/** 保留上下文注入投影成历史改写签名；未注入（offset<=0）则无签名。 */
export function buildRetainedContextRewriteSignals(input: {
  messageIndexOffset: number
  messages: readonly ModelMessage[]
}): ProviderHistoryRewriteSignal[] {
  if (input.messageIndexOffset <= 0) return []

  const retainedMessage = input.messages[0]
  return [
    {
      kind: 'retained-context-injection',
      details: {
        messageHash: shortHash(JSON.stringify(retainedMessage?.content ?? '')),
      },
    },
  ]
}
