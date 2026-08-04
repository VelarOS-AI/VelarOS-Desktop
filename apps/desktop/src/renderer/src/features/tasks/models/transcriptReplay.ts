/**
 * 定时任务运行 transcript → 聊天消息的纯适配层。
 *
 * 把单文件 transcript（{@link ScheduledTaskRunTranscript}）的扁平区块转成既有聊天渲染组件
 * （ChatTranscript / MessageBubble / AssistantMessageSegments / MessageToolActivity）消费的
 * {@link ChatMessage} 形态，从而复用聊天回放而不重建渲染器。全部纯函数，便于单测。
 */
import type { ChatMessage, ContentBlock } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isPresent, isString, optionalWhen } from '@velaros-ai/core'

import { type ScheduledTaskRunTranscript } from '@velaros/ipc'

import type { ChatWorkerThread } from '@hooks/chat'

export interface TranscriptReplayMessages {
  /** 触发任务的「用户」消息（prompt）。 */
  userMessage: ChatMessage
  /** 本次运行的「助手」消息（执行流）；无任何可渲染内容时为 null。 */
  assistantMessage: Nullable<ChatMessage>
}

/**
 * 把一次运行的 transcript 适配为一对用户/助手聊天消息。
 *
 * - 用户消息：携带任务提示词，复用普通用户气泡渲染。
 * - 助手消息：携带执行流区块。若 transcript 没有任何可渲染区块（如缺配置被跳过），
 *   返回 assistantMessage=null，调用方据此展示「无内容」占位。
 */
export function transcriptToReplayMessages(
  transcript: ScheduledTaskRunTranscript
): TranscriptReplayMessages {
  const runId = transcript.runId
  const isRunning = transcript.finishedAt === null
  const userMessage: ChatMessage = {
    id: `${runId}:coordinator`,
    role: 'user',
    conversationKind: 'turn-input',
    blocks: [{ type: 'text', text: transcript.prompt }],
    timestamp: transcript.startedAt,
  }

  const assistantBlocks: ContentBlock[] = []
  for (const block of transcript.blocks) {
    switch (block.kind) {
      case 'text': {
        if (!isBlank(block.text)) assistantBlocks.push({ type: 'text', text: block.text })
        break
      }
      case 'thinking': {
        if (!isBlank(block.text)) assistantBlocks.push({ type: 'thinking', text: block.text })
        break
      }
      case 'tool':
        assistantBlocks.push({
          type: 'tool-call',
          toolCallId: block.toolCallId,
          toolName: block.toolName,
          args: block.args,
          // result 已序列化为字符串；ToolCallBlock 渲染同时认 result 与 serializedResult。
          ...(isPresent(block.result)
            ? {
                result: block.result,
                serializedResult: block.result,
              }
            : {}),
          error: optionalWhen(isString, block.error),
          isRunning: isRunning && !isPresent(block.result) && !isPresent(block.error),
        })
        break
    }
  }

  const assistantMessage: Nullable<ChatMessage> = isEmpty(assistantBlocks)
    ? null
    : {
        id: `scheduled-run-${runId}-assistant`,
        role: 'assistant',
        blocks: assistantBlocks,
        timestamp: transcript.startedAt,
      }

  return { userMessage, assistantMessage }
}

export function transcriptToReplayWorkerThread(
  transcript: ScheduledTaskRunTranscript
): ChatWorkerThread {
  const replay = transcriptToReplayMessages(transcript)
  const messages = replay.assistantMessage
    ? [replay.userMessage, replay.assistantMessage]
    : [replay.userMessage]
  const failed = transcript.status === 'failed'

  return {
    threadId: transcript.runId,
    activationId: transcript.runId,
    taskId: transcript.taskId,
    nodeId: null,
    title: transcript.taskName,
    agentName: null,
    roleId: null,
    phase: null,
    status: transcript.finishedAt === null ? 'running' : failed ? 'failed' : 'completed',
    workspaceTarget: null,
    dag: null,
    subagentType: null,
    customAgentName: null,
    mode: null,
    model: null,
    startedAt: transcript.startedAt,
    updatedAt: transcript.finishedAt ?? transcript.startedAt,
    input: transcript.prompt,
    output: null,
    summary: failed ? null : (transcript.detail ?? null),
    error: failed ? transcript.detail : null,
    messages,
  }
}
