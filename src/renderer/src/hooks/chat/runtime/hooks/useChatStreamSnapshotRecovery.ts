import { useEffect } from 'react'
import type { ChatStreamSnapshot } from '@velaros/ipc/protocol'

import { Log } from '@velaros-ai/velaros/core'

import { getChatState, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { getChatStreamProjectionCheckpoint } from '@/hooks/chat/runtime/models/chatStreamingStore'
import { saveSessionToDisk } from '@/hooks/chat/state/session/chatSessionDiskIO'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { rendererIpc } from '@/ipc'

const log = Log.tag('chat-stream-snapshot-recovery')

interface UseChatStreamSnapshotRecoveryOptions {
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

export function useChatStreamSnapshotRecovery({
  applyStreamSnapshot,
}: UseChatStreamSnapshotRecoveryOptions): void {
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const sessionIds = useChatStore((state) =>
    state.chat.sessions
      .filter((session) => !session.corrupted)
      .map((session) => session.id)
      .join('\0')
  )
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!hydrated) return
    const generation = start()

    const recoverSnapshots = async (): Promise<void> => {
      try {
        const cursors = getChatState()
          .sessions.filter((session) => !session.corrupted)
          .map((session) => ({
            sessionId: session.id,
            afterSequence: getChatStreamProjectionCheckpoint(session.id).snapshot().sequence,
          }))
        const snapshots = await rendererIpc.chat.getChatStreamSnapshots({ cursors })

        if (!isActive(generation)) return

        for (const snapshot of snapshots) {
          applyStreamSnapshot(snapshot)
          const session = getChatState().sessions.find(
            (entry) => entry.id === snapshot.sourceSessionId
          )
          if (session) saveSessionToDisk(session)
        }
      } catch (error) {
        log.error('恢复聊天流快照失败，恢复数据尚未确认；重新连接后可重试', {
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
  }, [
    abandonInFlightRequests,
    applyStreamSnapshot,
    completeIfActive,
    hydrated,
    isActive,
    sessionIds,
    start,
  ])
}
