import type { ChatMessage } from '@velaros/core/types'

import type { ChatWorkerThread } from '@hooks/chat'

export interface WorkerThreadTranscriptPlacement {
  beforeTranscript: ChatWorkerThread[]
  afterMessageId: Map<string, ChatWorkerThread[]>
}

function sortWorkerThreadsByStartTime(threads: readonly ChatWorkerThread[]): ChatWorkerThread[] {
  return [...threads].sort((left, right) => {
    const timestampDelta = left.startedAt - right.startedAt

    if (timestampDelta !== 0) return timestampDelta

    return left.threadId.localeCompare(right.threadId)
  })
}

function findWorkerThreadAnchorMessageId(
  messages: readonly ChatMessage[],
  thread: ChatWorkerThread
): Nullable<string> {
  let anchorMessageId: Nullable<string> = null
  let anchorTimestamp = Number.NEGATIVE_INFINITY

  messages.forEach((message) => {
    if (message.timestamp > thread.startedAt) return
    if (message.timestamp < anchorTimestamp) return

    anchorMessageId = message.id
    anchorTimestamp = message.timestamp
  })

  return anchorMessageId
}

export function groupWorkerThreadsByTranscriptAnchor(
  messages: readonly ChatMessage[],
  threads: readonly ChatWorkerThread[]
): WorkerThreadTranscriptPlacement {
  const beforeTranscript: ChatWorkerThread[] = []
  const afterMessageId = new Map<string, ChatWorkerThread[]>()

  sortWorkerThreadsByStartTime(threads).forEach((thread) => {
    const anchorMessageId = findWorkerThreadAnchorMessageId(messages, thread)

    if (!anchorMessageId) {
      beforeTranscript.push(thread)
      return
    }

    const anchoredThreads = afterMessageId.get(anchorMessageId)

    if (anchoredThreads) {
      anchoredThreads.push(thread)
      return
    }

    afterMessageId.set(anchorMessageId, [thread])
  })

  return { beforeTranscript, afterMessageId }
}
