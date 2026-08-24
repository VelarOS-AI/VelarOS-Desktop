/**
 * 定时任务运行 transcript → 聊天消息的纯适配层。
 *
 * 把单文件 transcript（{@link ScheduledTaskRunTranscript}）的扁平区块转成既有聊天渲染组件
 * （ChatTranscript / MessageBubble / AssistantMessageSegments / MessageToolActivity）消费的
 * {@link ChatMessage} 形态，从而复用聊天回放而不重建渲染器。全部纯函数，便于单测。
 */
import { type ScheduledTaskRunTranscript } from '@velaros/ipc'

import type { ChatWorkerThread } from '@hooks/chat'
import { unattendedTranscriptToWorkerThread } from '@/features/tasks/unattended/unattendedTranscriptReplay'

export function transcriptToReplayWorkerThread(
  transcript: ScheduledTaskRunTranscript
): ChatWorkerThread {
  return unattendedTranscriptToWorkerThread(transcript)
}
