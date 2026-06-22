import { useEffect } from 'react'

import type { ChatStreamSnapshot } from '@velaros/core/types'

import { getChatStreamConsumer } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

const log = Log.tag('chat-stream-snapshot-recovery')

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
        const cursors = stateRef.current.sessions.flatMap((session) => {
          const workspaceContextCursors = session.workspaceContexts.map((context) => ({
            sessionId: session.id,
            workspaceContextId: context.id,
            afterSequence: getChatStreamConsumer(session.id, context.id).latestAppliedSequence,
          }))
          return workspaceContextCursors
        })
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
  }, [abandonInFlightRequests, applyStreamSnapshot, completeIfActive, isActive, start, stateRef])
}
