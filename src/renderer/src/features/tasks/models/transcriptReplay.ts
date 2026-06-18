/**
 * 定时任务运行 transcript → 聊天消息的纯适配层。
 *
 * 把单文件 transcript（{@link ScheduledTaskRunTranscript}）的扁平区块转成既有聊天渲染组件
 * （AssistantMessageBubble / AssistantMessageSegments / MessageToolActivity）消费的
 * {@link ChatMessage} 形态，从而复用聊天回放而不重建渲染器。全部纯函数，便于单测。
 */
import type {
  ChatMessage,
  ContentBlock,
  ScheduledTaskRunTranscript,
  ScheduledTaskTranscriptBlock,
} from '@velaros/core/types'

/** 把 transcript 的单个区块映射为聊天 ContentBlock；空文本/思考区块返回 null 由调用方过滤。 */
function transcriptBlockToContentBlock(
  block: ScheduledTaskTranscriptBlock
): Nullable<ContentBlock> {
  switch (block.kind) {
    case 'text': {
      if (block.text.isBlank) return null
      return { type: 'text', text: block.text }
    }
    case 'thinking': {
      if (block.text.isBlank) return null
      return { type: 'thinking', text: block.text }
    }
    case 'tool':
      return {
        type: 'tool-call',
        toolCallId: block.toolCallId,
        toolName: block.toolName,
        args: block.args,
        // result 已序列化为字符串；ToolCallBlock 渲染同时认 result 与 serializedResult。
        result: block.result ?? undefined,
        serializedResult: block.result ?? undefined,
        error: block.error ?? undefined,
        isRunning: false,
      }
  }
}

/** 把 transcript 区块列表转成助手消息的 ContentBlock 列表（过滤空块）。 */
export function transcriptBlocksToContentBlocks(
  blocks: ScheduledTaskTranscriptBlock[]
): ContentBlock[] {
  const result: ContentBlock[] = []
  for (const block of blocks) {
    const content = transcriptBlockToContentBlock(block)
    if (content) result.push(content)
  }
  return result
}

export interface TranscriptReplayMessages {
  /** 触发任务的「用户」消息（prompt）。 */
  userMessage: ChatMessage
  /** 本次运行的「助手」消息（执行流）；无任何可渲染内容时为 null。 */
  assistantMessage: Nullable<ChatMessage>
}

/**
 * 把一次运行的 transcript 适配为一对 user/assistant 聊天消息。
 *
 * - user：携带任务 prompt，复用普通用户气泡渲染。
 * - assistant：携带执行流区块。若 transcript 没有任何可渲染区块（如缺配置被 skip），
 *   返回 assistantMessage=null，调用方据此展示「无内容」占位。
 */
export function transcriptToReplayMessages(
  transcript: ScheduledTaskRunTranscript
): TranscriptReplayMessages {
  const runId = transcript.runId
  const userMessage: ChatMessage = {
    id: `scheduled-run-${runId}-user`,
    role: 'user',
    blocks: [{ type: 'text', text: transcript.prompt }],
    timestamp: transcript.startedAt,
  }

  const assistantBlocks = transcriptBlocksToContentBlocks(transcript.blocks)
  const assistantMessage: Nullable<ChatMessage> = assistantBlocks.isEmpty
    ? null
    : {
        id: `scheduled-run-${runId}-assistant`,
        role: 'assistant',
        blocks: assistantBlocks,
        timestamp: transcript.finishedAt ?? transcript.startedAt,
      }

  return { userMessage, assistantMessage }
}
