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
      // 注意：不用指纹检查——debounce 会在 async IPC 发出前就更新指纹 ref，
      // 若应用在 async IPC 完成前关闭，指纹已匹配但文件未落盘，导致 stripped
      // 版本留在 localStorage 而 workspace 文件为空，重启后上下文丢失。
      // 关闭时无条件 sync 写成本极低，可安全兜底。
      persistChatSessionWorkspacePayloadsSync({
        sessions: buildPersistableSessionWorkspacePayloads(stateRef.current.sessions),
      })
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [stateRef])
}
