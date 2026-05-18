/**
 * useChatPersistence — 写入触发钩子
 *
 * 写入时机：
 *  1. isStreaming: true → false（模型回复完成）→ 异步写磁盘
 *  2. 组件 unmount → 异步写磁盘
 *  3. beforeunload → 同步写磁盘（所有 session）
 */
import { useEffect, useRef } from 'react'

import {
  persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync,
} from '@hooks/chat/runtime/ipc/chatPersistenceIpcEffects'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

import {
  saveSessionToDisk,
  saveSessionToDiskSync,
} from '../../state/session/chatSessionDiskIO'
import {
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
} from '../../state/session/chatSessionState'

interface ChatStateRef {
  current: ChatState
}

export function useChatPersistence(
  state: ChatState,
  stateRef: ChatStateRef,
  flushPendingStreamText?: () => void
): void {
  const workspacePayloadFingerprintRef = useRef('')
  const prevStreamingRef = useRef<Record<string, boolean>>({})
  const flushPendingStreamTextLatest = useLatest(flushPendingStreamText)

  // ── 检测 isStreaming: true → false，立即写磁盘 ────────────────────────────
  useEffect(() => {
    const prevStreaming = prevStreamingRef.current
    const nextStreaming: Record<string, boolean> = {}
    const justFinished = state.sessions.filter((s) => {
      nextStreaming[s.id] = s.isStreaming
      return !s.isStreaming && prevStreaming[s.id] === true
    })
    prevStreamingRef.current = nextStreaming

    if (justFinished.isEmpty) return

    for (const session of justFinished) {
      saveSessionToDisk(session)
    }

    const fp = buildSessionWorkspacePayloadStateFingerprint(state.sessions)
    if (fp !== workspacePayloadFingerprintRef.current) {
      workspacePayloadFingerprintRef.current = fp
      persistChatSessionWorkspacePayloads({
        sessions: buildPersistableSessionWorkspacePayloads(state.sessions),
      })
    }
  }, [state])

  // ── 组件 unmount 兜底 ────────────────────────────────────────────────────
  useEffect(
    () => () => {
      const current = stateRef.current
      for (const session of current.sessions) {
        saveSessionToDisk(session)
      }
      const fp = buildSessionWorkspacePayloadStateFingerprint(current.sessions)
      if (fp !== workspacePayloadFingerprintRef.current) {
        workspacePayloadFingerprintRef.current = fp
        persistChatSessionWorkspacePayloads({
          sessions: buildPersistableSessionWorkspacePayloads(current.sessions),
        })
      }
    },
    [stateRef]
  )

  const handleBeforeUnload = useMemoizedFn((): void => {
    flushPendingStreamTextLatest.current?.()
    const current = stateRef.current
    for (const session of current.sessions) {
      saveSessionToDiskSync(session)
    }
    persistChatSessionWorkspacePayloadsSync({
      sessions: buildPersistableSessionWorkspacePayloads(current.sessions),
    })
  })

  // ── beforeunload 同步写盘 ─────────────────────────────────────────────────
  useEventListener('beforeunload', handleBeforeUnload)
}
