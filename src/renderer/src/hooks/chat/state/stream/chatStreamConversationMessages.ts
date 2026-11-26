import { isRunGuidanceMessage } from '@velaros/ipc/protocol'

import { isEmpty, isUndefined } from '@velaros-ai/velaros/core'

import { type ChatMessage, type ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

import { appendAssistantMessage, createAssistantMessage } from './chatStreamMessage.shared'

type Block = ChatMessage['blocks'][number]

/**
 * 一次运行的全部回合思考、正文、脚本卡与小部件都在这一条助手消息里；运行中补充的话被纳入之后另起一段（见
 * runSegmentIndexes）。
 */
export function conversationRunMessageId(runId: string): string {
  return `conversation:run:${runId}`
}

/**
 * 去掉运行消息里还没被协议接纳的 preview 正文块；
 * 块清空的消息整条去掉。运行收尾与重启恢复都经这里。
 */
export function withoutConversationPreviews(messages: ChatMessage[]): ChatMessage[] {
  return messages.flatMap((message) => {
    if (!message.blocks.some(isPreviewBlock)) return [message]
    const blocks = message.blocks.filter((block) => !isPreviewBlock(block))
    return isEmpty(blocks) ? [] : [{ ...message, blocks }]
  })
}

/** 上次停在运行中的会话恢复时，将未结算的脚本和媒体占位按取消收掉。 */
export function withSettledActivities(message: ChatMessage): ChatMessage {
  if (!message.blocks.some(isUnsettledActivity)) return message
  return {
    ...message,
    blocks: message.blocks.map((block) =>
      isUnsettledActivity(block) ? { ...block, status: 'cancelled' } : block
    ),
  }
}

function isUnsettledActivity(
  block: Block
): block is Extract<Block, { type: 'script-execution' | 'media-generation' }> {
  return (
    (block.type === 'script-execution' &&
      ['writing', 'queued', 'running'].includes(block.status)) ||
    (block.type === 'media-generation' && block.status === 'generating')
  )
}

function isPreviewBlock(block: Block): boolean {
  return block.type === 'text' && !!block.preview
}

/**
 * 一次运行在会话里的各段：头一段的 id 是 conversation:run:<runId>；运行中补充的话被纳入之后，模型接着写的
 * 另起一段排在那句话下面，id 后面接那句话的 id。
 */
export function runSegmentIndexes(messages: readonly ChatMessage[], runId: string): number[] {
  const id = conversationRunMessageId(runId)
  return messages.flatMap((message, index) =>
    message.id === id || message.id.startsWith(`${id}:`) ? [index] : []
  )
}

/**
 * 新块接在哪：运行最后一段下面紧跟的补充消息里有已纳入的，模型是看过那句话才接着写的，新块另起一段排在最后一条
 * 已纳入的下面；还没纳入的留在底下等。否则接进最后一段。
 */
function resolveRunTail(
  messages: readonly ChatMessage[],
  last: number
): { segment: number } | { after: ChatMessage; position: number } {
  let tail: { segment: number } | { after: ChatMessage; position: number } = { segment: last }
  for (let position = last + 1; position < messages.length; position += 1) {
    const message = messages[position]
    if (!message || (!isRunGuidanceMessage(message) && !message.peerOrigin)) break
    if (
      (message.peerOrigin && message.peerOrigin.relation !== 'parent') ||
      message.guidanceStatus === 'applied'
    )
      tail = { after: message, position }
  }
  return tail
}

function sameBlocks(current: readonly Block[], next: readonly Block[]): boolean {
  return current.length === next.length && current.every((block, index) => block === next[index])
}

/**
 * 按运行改块：各段的块连成一串交给 update。原有的块（原样的、原位替换的）回到它原来那一段，删掉的从那一段里去掉，
 * 新块接到运行的尾巴上（见 resolveRunTail）；块清空的段整条去掉。
 */
export function updateRunMessage(
  session: ChatSession,
  runId: string,
  update: (blocks: Block[]) => Block[]
): ChatSession {
  const segments = runSegmentIndexes(session.messages, runId)
  const current = segments.flatMap((index) => session.messages[index]?.blocks ?? [])
  const blocks = update(current)
  if (blocks === current) return session
  const last = segments.at(-1)
  if (isUndefined(last)) {
    if (isEmpty(blocks)) return session
    return appendAssistantMessage(session, {
      ...createAssistantMessage(blocks),
      id: conversationRunMessageId(runId),
    })
  }

  const owner = new Map<Block, number>()
  for (const index of segments)
    for (const block of session.messages[index]?.blocks ?? []) owner.set(block, index)
  const placed = new Map<number, Block[]>(segments.map((index) => [index, []]))
  const added: Block[] = []
  const sameLength = blocks.length === current.length
  blocks.forEach((block, position) => {
    const replaced = current[position]
    // 原位替换：串长不变，新块归到被它换掉的那一块所在的段
    const index = owner.get(block) ?? (sameLength && replaced ? owner.get(replaced) : undefined)
    if (isUndefined(index)) added.push(block)
    else placed.get(index)?.push(block)
  })

  const tail = isEmpty(added) ? null : resolveRunTail(session.messages, last)
  const messages: ChatMessage[] = []
  session.messages.forEach((message, index) => {
    const kept = placed.get(index)
    let next = kept && !sameBlocks(message.blocks, kept) ? { ...message, blocks: kept } : message
    if (tail && 'segment' in tail && tail.segment === index)
      next = { ...next, blocks: [...next.blocks, ...added] }
    if (!kept || !isEmpty(next.blocks)) messages.push(next)
    if (tail && 'after' in tail && tail.position === index) {
      const scope = session.messages[last]
      messages.push({
        ...createAssistantMessage(added, { runId: scope?.runId, turnId: scope?.turnId }),
        id: `${conversationRunMessageId(runId)}:${tail.after.id}`,
      })
    }
  })
  return { ...session, messages, updatedAt: Date.now() }
}

export function replaceAt(blocks: Block[], index: number, block: Block): Block[] {
  return blocks.map((item, position) => (position === index ? block : item))
}
