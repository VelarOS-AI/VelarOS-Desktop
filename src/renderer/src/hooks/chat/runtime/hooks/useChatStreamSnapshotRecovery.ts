import { useEffect } from 'react'
import type { ChatStreamSnapshot } from '@shared/types'
import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import { chatStreamingStore } from '@/hooks/chat/runtime/models/chatStreamingStore'

interface UseChatStreamSnapshotRecoveryOptions {
  stateRef: { current: ChatState }
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

export function useChatStreamSnapshotRecovery({
  stateRef,
  applyStreamSnapshot,
}: UseChatStreamSnapshotRecoveryOptions): void {
  useEffect(() => {
    let cancelled = false

    const recoverSnapshots = async (): Promise<void> => {
      try {
        const cursors = stateRef.current.sessions.map((session) => ({
          sessionId: session.id,
          afterSequence: chatStreamingStore.lastStreamSequences.get(session.id) ?? 0,
        }))
        const snapshots = await window.api.getChatStreamSnapshots({ cursors })

        if (cancelled) {
          return
        }

        for (const snapshot of snapshots) {
          applyStreamSnapshot(snapshot)
        }
      } catch {
        return
      }
    }

    void recoverSnapshots()

    return () => {
      cancelled = true
    }
  }, [applyStreamSnapshot, stateRef])
}
