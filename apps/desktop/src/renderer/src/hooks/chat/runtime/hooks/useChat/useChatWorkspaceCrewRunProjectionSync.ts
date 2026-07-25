import { useEffect } from 'react'
import { isBlank, isEmpty, isNonBlankString } from '@velaros-ai/core'

import { getWorkspaceCrewDebugSnapshot } from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'
import { applyWorkspaceCrewDebugSnapshotToSession } from '@hooks/chat/runtime/ipc/chatWorkspaceCrewProjection.pure'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

export function selectWorkspaceCrewProjectionSessionIds({
  activeSessionId,
  sessions,
}: {
  activeSessionId: string
  sessions: readonly ChatSession[]
}): string[] {
  return sessions.flatMap((session) => {
    const hasWorkspaceContextCrewRuns = [session].some(
      (context) => !isEmpty(context.crewAgentRuns)
    )
    const hasStreamingWorkspaceContext = [session].some(
      (context) => context.isStreaming
    )
    if (
      session.id === activeSessionId ||
      session.isStreaming ||
      hasStreamingWorkspaceContext ||
      !isEmpty(session.crewAgentRuns) ||
      hasWorkspaceContextCrewRuns
    ) return [session.id]
    return []
  })
}

export function useChatWorkspaceCrewRunProjectionSyncEffect({
  activeSessionId,
  enabled,
  sessions,
}: {
  activeSessionId: string
  enabled: boolean
  sessions: readonly ChatSession[]
}): void {
  const sessionIdsKey = selectWorkspaceCrewProjectionSessionIds({
    activeSessionId,
    sessions,
  }).join('\n')

  useEffect(() => {
    if (!enabled || isBlank(sessionIdsKey)) return undefined

    let active = true
    let inFlight = false
    const sessionIds = sessionIdsKey.split('\n').filter(isNonBlankString)
    const sessionIdSet = new Set(sessionIds)

    const refresh = async (requestedSessionIds = sessionIds): Promise<void> => {
      if (inFlight) return
      inFlight = true
      try {
        await Promise.all(requestedSessionIds.map(async (sessionId) => {
          const snapshot = await getWorkspaceCrewDebugSnapshot(sessionId, { kind: 'crew' })
          if (!active || !snapshot) return
          updateChatSession(sessionId, (session) =>
            applyWorkspaceCrewDebugSnapshotToSession(session, snapshot)
          )
        }))
      } finally {
        inFlight = false
      }
    }

    void refresh()
    const unsubscribe = rendererIpc.chat.onWorkspaceCrewDebugSnapshotChanged((event) => {
      if (!sessionIdSet.has(event.sessionId)) return
      void refresh([event.sessionId])
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [enabled, sessionIdsKey])
}
