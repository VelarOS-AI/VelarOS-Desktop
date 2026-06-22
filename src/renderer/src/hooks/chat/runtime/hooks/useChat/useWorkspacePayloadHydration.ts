import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'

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
      if (!session || !sessionNeedsWorkspacePayloadHydration(session)) return

      const hydrationPromise = (async () => {
        const { loadChatSessionWorkspacePayloadSnapshot } = await import(
          '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'
        )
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

interface WorkspaceRootSyncApi {
  setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
}

export function useWorkspaceActiveSessionSyncEffect(params: {
  currentSessionId: string
  workspaceVersion: number
  activeWorkspaceContextRootPath?: LooseOptional<string>
  workspaceRootApi?: WorkspaceRootSyncApi
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}): void {
  const {
    currentSessionId,
    workspaceVersion,
    activeWorkspaceContextRootPath,
    workspaceRootApi,
    ensureSessionWorkspacePayloadsHydrated,
  } = params

  useEffect(() => {
    const sessionId = currentSessionId

    let cancelled = false

    void import('@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge').then((module) => {
      if (cancelled) return

      void module.syncWorkspaceForActiveChatSession(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
        activeWorkspaceContextRootPath,
        workspaceRootApi,
      })
    })

    return () => {
      cancelled = true
    }
  }, [
    activeWorkspaceContextRootPath,
    currentSessionId,
    ensureSessionWorkspacePayloadsHydrated,
    workspaceRootApi,
    workspaceVersion,
  ])
}
