import { useCallback, useRef } from 'react'
import type { MutableRefObject } from 'react'

import { getChatState, setChatState } from '@hooks/chat/runtime/models/chatStore'

import {
  applyWorkspacePayloadSnapshotToSession,
  sessionNeedsWorkspacePayloadHydration,
} from '../../../state/session/chatSessionState'

export function useEnsureSessionWorkspacePayloadsHydrated(): (
  sessionId: string
) => Promise<void> {
  const workspacePayloadHydrationRef = useRef(new Map<string, Promise<void>>())

  return useCallback(
    async (sessionId: string): Promise<void> => {
      const existingPromise = workspacePayloadHydrationRef.current.get(sessionId)
      if (existingPromise) {
        await existingPromise
        return
      }

      const session = getChatState().sessions.find((entry) => entry.id === sessionId)
      if (!session || !sessionNeedsWorkspacePayloadHydration(session)) return

      const hydrationPromise = (async () => {
        const { loadChatSessionWorkspacePayloadSnapshot } = await import(
          '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'
        )
        const snapshot = await loadChatSessionWorkspacePayloadSnapshot(sessionId)

        setChatState((prev) => ({
          ...prev,
          sessions: prev.sessions.map((entry) =>
            entry.id === sessionId ? applyWorkspacePayloadSnapshotToSession(entry, snapshot) : entry
          ),
        }))
      })().finally(() => {
        workspacePayloadHydrationRef.current.delete(sessionId)
      })

      workspacePayloadHydrationRef.current.set(sessionId, hydrationPromise)
      await hydrationPromise
    },
    []
  )
}

export function useWorkspaceSessionSyncRefs(): {
  previousSessionIdRef: MutableRefObject<Nullable<string>>
  workspaceSyncTokenRef: MutableRefObject<number>
} {
  const previousSessionIdRef = useRef<string>(null)
  const workspaceSyncTokenRef = useRef(0)
  return { previousSessionIdRef, workspaceSyncTokenRef }
}
