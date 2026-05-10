import { useEffect, useRef } from 'react'
import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
  persistHotState,
  persistState,
} from '../../state/session/chatSessionState'
import {
  persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync,
} from '@/hooks/chat/runtime/ipc/chatPersistenceIpcEffects'

interface ChatStateRef {
  current: ChatState
}

export function useChatPersistence(state: ChatState, stateRef: ChatStateRef): void {
  const persistTimerRef = useRef<number | null>(null)
  const workspacePayloadFingerprintRef = useRef('')

  useEffect(() => {
    persistHotState(state)

    if (persistTimerRef.current) {
      window.clearTimeout(persistTimerRef.current)
    }

    persistTimerRef.current = window.setTimeout(() => {
      persistState(state)
      const workspacePayloadFingerprint = buildSessionWorkspacePayloadStateFingerprint(
        state.sessions
      )
      if (workspacePayloadFingerprint !== workspacePayloadFingerprintRef.current) {
        workspacePayloadFingerprintRef.current = workspacePayloadFingerprint
        persistChatSessionWorkspacePayloads({
          sessions: buildPersistableSessionWorkspacePayloads(state.sessions),
        })
      }
      persistTimerRef.current = null
    }, 200)

    return () => {
      if (persistTimerRef.current) {
        window.clearTimeout(persistTimerRef.current)
      }
    }
  }, [state])

  useEffect(
    () => () => {
      if (persistTimerRef.current) {
        window.clearTimeout(persistTimerRef.current)
      }

      persistHotState(stateRef.current)
      persistState(stateRef.current)
      const workspacePayloadFingerprint = buildSessionWorkspacePayloadStateFingerprint(
        stateRef.current.sessions
      )
      if (workspacePayloadFingerprint !== workspacePayloadFingerprintRef.current) {
        workspacePayloadFingerprintRef.current = workspacePayloadFingerprint
        persistChatSessionWorkspacePayloads({
          sessions: buildPersistableSessionWorkspacePayloads(stateRef.current.sessions),
        })
      }
    },
    [stateRef]
  )

  useEffect(() => {
    const handleBeforeUnload = (): void => {
      persistHotState(stateRef.current)
      persistState(stateRef.current)
      // sendSync：确保关窗前 workspace payload 同步落盘，不依赖异步 IPC 竞态。
      const workspacePayloadFingerprint = buildSessionWorkspacePayloadStateFingerprint(
        stateRef.current.sessions
      )
      if (workspacePayloadFingerprint !== workspacePayloadFingerprintRef.current) {
        persistChatSessionWorkspacePayloadsSync({
          sessions: buildPersistableSessionWorkspacePayloads(stateRef.current.sessions),
        })
      }
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [stateRef])
}
