import { useEffect } from 'react'
import { isEmpty } from '@velaros-ai/core'
import type { SystemWorkspaceFilesChangedEvent } from '@velaros-ai/core/types'

import { setChatState } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContext } from '@hooks/chat/state/session/chatSessionState'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

function bumpWorkspaceVersion(session: ChatSession): ChatSession {
  return {
    ...session,
    workspaceVersion: session.workspaceVersion + 1,
  }
}

export function applyWorkspaceFilesChangedToChatState(
  state: ChatState,
  event: SystemWorkspaceFilesChangedEvent
): ChatState {
  if (event.source === 'filesystem-watch') return state
  if (isEmpty(event.sessionIds)) return state

  const changedSessionIds = new Set(event.sessionIds)
  const changedRootPath = event.rootPath.trim()
  let didChange = false
  const sessions = state.sessions.map((session) => {
    if (!changedSessionIds.has(session.id)) return session

    const matchingContext = changedRootPath
      ? [session].find((context) => context.rootPath?.trim() === changedRootPath)
      : null

    didChange = true
    return matchingContext
      ? updateSessionWorkspaceContext(session, bumpWorkspaceVersion)
      : bumpWorkspaceVersion(session)
  })

  return didChange
    ? {
        ...state,
        sessions,
      }
    : state
}

export function useChatWorkspaceFilesChangedSyncEffect({
  enabled = true,
}: {
  enabled?: boolean
}): void {
  const handleChanged = useMemoizedFn((event: SystemWorkspaceFilesChangedEvent): void => {
    if (!enabled) return

    setChatState((state) => applyWorkspaceFilesChangedToChatState(state, event))
  })

  useEffect(() => {
    if (!enabled) return undefined

    return rendererIpc.workspace.onWorkspaceFilesChanged(handleChanged)
  }, [enabled, handleChanged])
}
