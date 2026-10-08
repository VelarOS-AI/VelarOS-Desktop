import { isEmpty } from '@velaros-ai/core'

import { type ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'

function chooseWorkerThreadMessages(
  liveThread: ChatWorkerThread,
  loadedThread: ChatWorkerThread
): ChatWorkerThread['messages'] {
  return isEmpty(liveThread.messages) ? loadedThread.messages : liveThread.messages
}

export function resolveWorkerThreadDetailThread(
  liveThread: ChatWorkerThread,
  loadedThread: Nullable<ChatWorkerThread>
): ChatWorkerThread {
  if (!loadedThread) return liveThread

  return {
    ...loadedThread,
    ...liveThread,
    input: liveThread.input ?? loadedThread.input,
    output: liveThread.output ?? loadedThread.output,
    summary: liveThread.summary ?? loadedThread.summary,
    error: liveThread.error ?? loadedThread.error,
    messages: chooseWorkerThreadMessages(liveThread, loadedThread),
    startedAt: liveThread.startedAt || loadedThread.startedAt,
    updatedAt: Math.max(liveThread.updatedAt, loadedThread.updatedAt),
  }
}
