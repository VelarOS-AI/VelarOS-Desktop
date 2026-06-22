import { useEffect } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/core/types'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContextProjection } from '@hooks/chat/state/session/chatSessionState'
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
  if (event.sessionIds.isEmpty) return state

  const changedSessionIds = new Set(event.sessionIds)
  const changedRootPath = event.rootPath.trim()
  let didChange = false
  const sessions = state.sessions.map((session) => {
    if (!changedSessionIds.has(session.id)) return session

    const matchingContext = changedRootPath
      ? session.workspaceContexts.find((context) => context.rootPath?.trim() === changedRootPath)
      : null

    didChange = true
    return matchingContext
      ? updateSessionWorkspaceContextProjection(session, matchingContext.id, bumpWorkspaceVersion)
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
  setState,
}: {
  enabled?: boolean
  setState: Dispatch<SetStateAction<ChatState>>
}): void {
  const handleChanged = useMemoizedFn((event: SystemWorkspaceFilesChangedEvent): void => {
    if (!enabled) return

    setState((state) => applyWorkspaceFilesChangedToChatState(state, event))
  })

  useEffect(() => {
    if (!enabled) return undefined

    return rendererIpc.workspace.onWorkspaceFilesChanged(handleChanged)
  }, [enabled, handleChanged])
}
