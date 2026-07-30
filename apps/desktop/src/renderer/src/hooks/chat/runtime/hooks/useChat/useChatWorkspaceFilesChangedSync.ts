import { useEffect } from 'react'
import { isEmpty } from '@velaros-ai/core'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/ipc'

import { setChatState } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

function bumpWorkspaceVersion(session: ChatSession): ChatSession {
  return {
    ...session,
    workspaceVersion: session.workspaceVersion + 1,
  }
}

/**
 * 只认「工具写盘」这类由 agent 触发的变更事件；`filesystem-watch`（外部编辑器改文件）在此
 * 忽略——它会在用户毫无操作时把工作区版本推高，触发整轮工作区重扫。
 */
function applyWorkspaceFilesChangedToChatState(
  state: ChatState,
  event: SystemWorkspaceFilesChangedEvent
): ChatState {
  if (event.source === 'filesystem-watch') return state
  if (isEmpty(event.sessionIds)) return state

  const changedSessionIds = new Set(event.sessionIds)
  let didChange = false
  const sessions = state.sessions.map((session) => {
    if (!changedSessionIds.has(session.id)) return session

    didChange = true
    return bumpWorkspaceVersion(session)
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
