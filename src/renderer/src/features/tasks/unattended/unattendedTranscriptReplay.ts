import type { ChatMessage, ContentBlock } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isNull, isPresent, isString, optionalWhen } from '@velaros-ai/core'

import type { ScheduledTaskRunStatus, ScheduledTaskTranscriptBlock } from '@velaros/ipc'

import type { ChatWorkerThread } from '@hooks/chat'

interface UnattendedTranscriptReplayInput {
  runId: string
  taskId: string
  taskName: string
  prompt: string
  startedAt: number
  finishedAt: Nullable<number>
  status: ScheduledTaskRunStatus
  detail: Nullable<string>
  blocks: ScheduledTaskTranscriptBlock[]
}

/** 定时任务与建议任务共用的无人值守 transcript → worker-thread 回放适配器。 */
export function unattendedTranscriptToWorkerThread(
  transcript: UnattendedTranscriptReplayInput
): ChatWorkerThread {
  const isInterrupted = transcript.status === 'interrupted'
  const isRunning = isNull(transcript.finishedAt) && !isInterrupted
  const userMessage: ChatMessage = {
    id: `${transcript.runId}:coordinator`,
    role: 'user',
    conversationKind: 'turn-input',
    blocks: [{ type: 'text', text: transcript.prompt }],
    timestamp: transcript.startedAt,
  }
  const assistantBlocks: ContentBlock[] = []

  for (const block of transcript.blocks) {
    switch (block.kind) {
      case 'text':
        if (!isBlank(block.text)) assistantBlocks.push({ type: 'text', text: block.text })
        break
      case 'thinking':
        if (!isBlank(block.text)) assistantBlocks.push({ type: 'thinking', text: block.text })
        break
      case 'tool':
        assistantBlocks.push({
          type: 'tool-call',
          toolCallId: block.toolCallId,
          toolName: block.toolName,
          args: block.args,
          ...(isPresent(block.result)
            ? { result: block.result, serializedResult: block.result }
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
        id: `unattended-run-${transcript.runId}-assistant`,
        role: 'assistant',
        blocks: assistantBlocks,
        timestamp: transcript.startedAt,
      }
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
    status: isInterrupted ? null : isRunning ? 'running' : failed ? 'failed' : 'completed',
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
    summary: failed ? null : transcript.detail,
    error: failed ? transcript.detail : null,
    messages: assistantMessage ? [userMessage, assistantMessage] : [userMessage],
  }
}
