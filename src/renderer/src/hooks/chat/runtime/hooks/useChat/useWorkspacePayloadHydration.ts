import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import { loadChatSessionWorkspacePayloadSnapshot } from '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { syncWorkspaceForActiveChatSession } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

import {
  applyWorkspacePayloadSnapshotToSession,
  sessionNeedsWorkspacePayloadHydration,
} from '../../../state/session/chatSessionState'

export function useEnsureSessionWorkspacePayloadsHydrated(
  stateRef: MutableRefObject<ChatState>,
  setState: Dispatch<SetStateAction<ChatState>>
): (sessionId: string) => Promise<void> {
  const workspacePayloadHydrationRef = useRef(new Map<string, Promise<void>>())

  return useCallback(
    async (sessionId: string): Promise<void> => {
      const existingPromise = workspacePayloadHydrationRef.current.get(sessionId)
      if (existingPromise) {
        await existingPromise
        return
      }

      const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
      if (!session || !sessionNeedsWorkspacePayloadHydration(session)) {
        return
      }

      const hydrationPromise = (async () => {
        const snapshot = await loadChatSessionWorkspacePayloadSnapshot(sessionId)

        setState((prev) => ({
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
    [setState, stateRef]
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

export function useWorkspaceActiveSessionSyncEffect(params: {
  currentSessionId: string
  workspaceVersion: number
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    currentSessionId,
    workspaceVersion,
    ensureSessionWorkspacePayloadsHydrated,
  } = params

  useEffect(() => {
    const sessionId = currentSessionId

    void syncWorkspaceForActiveChatSession(sessionId, {
      ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
    })
  }, [currentSessionId, workspaceVersion, ensureSessionWorkspacePayloadsHydrated])
}
