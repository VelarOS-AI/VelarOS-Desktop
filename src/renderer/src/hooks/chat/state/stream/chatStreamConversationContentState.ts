import {
  type ChatStreamNoticeEvent,
  type ScriptExecutionBlock,
  type TextBlock,
  type ThinkingBlock,
} from '@velaros/ipc/protocol'

import {
  ConversationScriptNotice,
  isConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import {
  ConversationTextNotice,
  isConversationTextProjection,
} from '@shared/conversation/ConversationText'
import {
  ConversationThinkingNotice,
  isConversationThinkingProjection,
} from '@shared/conversation/ConversationThinking'
import { type ChatMessage, type ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

import { replaceAt, runSegmentIndexes, updateRunMessage } from './chatStreamConversationMessages'

/** 正文、思考与脚本共用主会话和子会话的归约入口。 */
export function applyConversationContentToSession(
  session: ChatSession,
  event: ChatStreamNoticeEvent
): ChatSession {
  switch (event.kind) {
    case ConversationScriptNotice:
      return applyConversationScriptToSession(session, event.payload)
    case ConversationTextNotice:
      return applyConversationTextToSession(session, event.payload)
    case ConversationThinkingNotice:
      return applyConversationThinkingToSession(session, event.payload)
    default:
      return session
  }
}

type Block = ChatMessage['blocks'][number]

/**
 * 这条正文或思考通知对应的块此刻在会话里的字；块还没有时返回 undefined。起搏器逐字揭示时从这里
 * 接着吐，不把界面上已有的字再吐一遍。
 */
export function conversationNoticeText(
  session: LooseOptional<ChatSession>,
  event: ChatStreamNoticeEvent
): LooseOptional<string> {
  const payload = event.payload
  if (event.kind === ConversationTextNotice && isConversationTextProjection(payload))
    return findRunBlock(
      session,
      payload.runId,
      (block) => block.type === 'text' && block.segmentId === payload.id
    )?.text
  if (event.kind === ConversationThinkingNotice && isConversationThinkingProjection(payload))
    return findRunBlock(
      session,
      payload.runId,
      (block) => block.type === 'thinking' && block.streamId === payload.id
    )?.text
  return undefined
}

function findRunBlock(
  session: LooseOptional<ChatSession>,
  runId: string,
  match: (block: Block) => boolean
): LooseOptional<TextBlock | ThinkingBlock> {
  const messages = session?.messages ?? []
  return runSegmentIndexes(messages, runId)
    .flatMap((index) => messages[index]?.blocks ?? [])
    .find(match) as LooseOptional<TextBlock | ThinkingBlock>
}

/** 预览与思考只会变长：比块里现有的字短、又是它前缀的快照已经过时（逐字揭示追上来之前的那一步），不回退。 */
function isStaleSnapshot(current: string, incoming: string): boolean {
  return incoming.length < current.length && current.startsWith(incoming)
}

/** 回合正文独立于工具接纳：preview 原位更新，结束或工具拒绝时均保留已生成正文。 */
function applyConversationTextToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationTextProjection(payload)) return session
  return updateRunMessage(session, payload.runId, (blocks) => {
    const current = blocks.find(
      (block): block is TextBlock => block.type === 'text' && block.segmentId === payload.id
    )
    const index = current ? blocks.indexOf(current) : -1
    if (payload.phase === 'preview' && current && !current.preview) return blocks
    if (payload.phase === 'preview' && current && isStaleSnapshot(current.text, payload.text))
      return blocks
    if (payload.phase === 'rejected') {
      if (current && !current.preview) return blocks
      const rejectedText = payload.text || current?.text
      if (!rejectedText) return blocks
      const rejected: TextBlock = {
        type: 'text',
        text: rejectedText,
        segmentId: payload.id,
        turnId: payload.turnId,
      }
      return current ? replaceAt(blocks, index, rejected) : [...blocks, rejected]
    }
    if (!payload.text)
      return current?.preview ? blocks.filter((_, position) => position !== index) : blocks
    const next: TextBlock = {
      type: 'text',
      text: payload.text,
      segmentId: payload.id,
      turnId: payload.turnId,
    }
    if (payload.phase === 'preview') next.preview = true
    return current ? replaceAt(blocks, index, next) : [...blocks, next]
  })
}

/**
 * 回合思考：同一回合的思考整段原位替换，恢复重放幂等；这一回合的响应作废时撤掉。思考变长后旧的译文
 * 对不上，一并去掉，结束后按需重新翻译。
 */
function applyConversationThinkingToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationThinkingProjection(payload)) return session
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex(
      (block) => block.type === 'thinking' && block.streamId === payload.id
    )
    if (payload.phase === 'rejected' || !payload.text)
      return index < 0 ? blocks : blocks.filter((_, position) => position !== index)
    const current = index >= 0 ? (blocks[index] as ThinkingBlock).text : undefined
    if (current === payload.text || (current && isStaleSnapshot(current, payload.text)))
      return blocks
    const next: ThinkingBlock = { type: 'thinking', text: payload.text, streamId: payload.id }
    return index >= 0 ? replaceAt(blocks, index, next) : [...blocks, next]
  })
}

/** 脚本卡：同一张卡的编写、执行与结果按 id 原位替换，恢复重放幂等；被撤回的卡移除。 */
function applyConversationScriptToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationScriptProjection(payload)) return session
  if (payload.status === 'discarded')
    return updateRunMessage(session, payload.runId, (blocks) => {
      const index = blocks.findIndex(
        (item) => item.type === 'script-execution' && item.id === payload.id
      )
      return index < 0 ? blocks : blocks.filter((_, position) => position !== index)
    })
  const {
    id,
    turnId,
    status,
    source,
    sourceTruncated,
    processOutput,
    processOutputTruncated,
    error,
  } = payload
  const block: ScriptExecutionBlock = {
    type: 'script-execution',
    id,
    kind: payload.kind,
    blobName: payload.blobName,
    startedAt: payload.startedAt,
    turnId,
    status,
    source,
    sourceTruncated,
    processOutput,
    processOutputTruncated,
    repairNote: payload.repairNote,
    calls: payload.calls.map((call) => ({
      module: call.moduleId,
      operation: call.operation,
      status: call.status,
      effect: call.effect,
      input: call.input,
      output: call.output,
      inputTruncated: call.inputTruncated,
      outputTruncated: call.outputTruncated,
    })),
    error,
    durationMs: payload.durationMs,
  }
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex(
      (item) => item.type === 'script-execution' && item.id === payload.id
    )
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}
