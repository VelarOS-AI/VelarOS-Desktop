import { useEffect } from 'react'
import { rendererIpc } from '@/ipc'

import type { ChatStreamSnapshot } from '@shared/types'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMonotonicAsyncRequest } from '@hooks/generic'

interface UseChatStreamSnapshotRecoveryOptions {
  stateRef: { current: ChatState }
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

export function useChatStreamSnapshotRecovery({
  stateRef,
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
        const cursors = stateRef.current.sessions.map((session) => ({
          sessionId: session.id,
          afterSequence: chatStreamingStore.lastStreamSequences.get(session.id) ?? 0,
        }))
        const snapshots = await rendererIpc.getChatStreamSnapshots({ cursors })

        if (!isActive(generation)) {
          return
        }

        for (const snapshot of snapshots) {
          applyStreamSnapshot(snapshot)
        }
      } catch {
        return
      } finally {
        completeIfActive(generation)
      }
    }

    void recoverSnapshots()

    return () => {
      abandonInFlightRequests()
    }
  }, [abandonInFlightRequests, applyStreamSnapshot, completeIfActive, isActive, start, stateRef])
}
