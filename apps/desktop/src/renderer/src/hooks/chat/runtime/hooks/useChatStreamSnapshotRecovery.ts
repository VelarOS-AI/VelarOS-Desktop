import { useEffect } from 'react'
import type { ChatStreamSnapshot } from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'

import { getChatState } from '@hooks/chat/runtime/models/chatStore'
import { getChatStreamConsumer } from '@hooks/chat/runtime/models/chatStreamingStore'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

const log = Log.tag('chat-stream-snapshot-recovery')

interface UseChatStreamSnapshotRecoveryOptions {
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

export function useChatStreamSnapshotRecovery({
  applyStreamSnapshot,
}: UseChatStreamSnapshotRecoveryOptions): void {
  const {
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    const generation = start()

    const recoverSnapshots = async (): Promise<void> => {
      try {
        const cursors = getChatState().sessions.map((session) => ({
          sessionId: session.id,
          afterSequence: getChatStreamConsumer(session.id).latestAppliedSequence,
        }))
        const snapshots = await rendererIpc.chat.getChatStreamSnapshots({ cursors })

        if (!isActive(generation)) return

        for (const snapshot of snapshots) {
          applyStreamSnapshot(snapshot)
        }
      } catch (error) {
        log.debug('恢复聊天流快照失败，等待后续流事件修正状态', {
          error: String(error),
        })
        return
      } finally {
        completeIfActive(generation)
      }
    }

    void recoverSnapshots()

    return () => {
      abandonInFlightRequests()
    }
  }, [abandonInFlightRequests, applyStreamSnapshot, completeIfActive, isActive, start])
}
