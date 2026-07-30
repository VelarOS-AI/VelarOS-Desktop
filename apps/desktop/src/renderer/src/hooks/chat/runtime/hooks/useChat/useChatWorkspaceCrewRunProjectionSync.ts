import { useEffect } from 'react'
import { isBlank, isEmpty, isNonBlankString } from '@velaros-ai/core'

import { getWorkspaceCrewDebugSnapshot } from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'
import { applyWorkspaceCrewDebugSnapshotToSession } from '@hooks/chat/runtime/ipc/chatWorkspaceCrewProjection.pure'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

/**
 * 需要拉取子 agent 运行投影的会话：当前活跃、正在流式、或已有 crew 运行记录。
 * 其余会话**刻意不拉**——投影是逐会话一次 IPC，全量拉会在会话多时把主进程压垮。
 */
function selectWorkspaceCrewProjectionSessionIds({
  activeSessionId,
  sessions,
}: {
  activeSessionId: string
  sessions: readonly ChatSession[]
}): string[] {
  return sessions.flatMap((session) =>
    session.id === activeSessionId || session.isStreaming || !isEmpty(session.crewAgentRuns)
      ? [session.id]
      : []
  )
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

    return () => {
      active = false
    }
  }, [enabled, sessionIdsKey])
}
