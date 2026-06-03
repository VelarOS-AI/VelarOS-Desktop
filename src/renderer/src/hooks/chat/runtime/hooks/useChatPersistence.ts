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
  getPersistableChatSessionsForDisk,
  shouldPersistChatSessionToDisk,
} from '../../state/session/chatSessionPersistencePolicy.pure'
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
      return !s.isStreaming && prevStreaming[s.id]
    })
    prevStreamingRef.current = nextStreaming

    const persistableFinished = justFinished.filter(shouldPersistChatSessionToDisk)

    if (persistableFinished.isEmpty) return

    for (const session of persistableFinished) {
      saveSessionToDisk(session)
    }

    const sessionsForPayloads = getPersistableChatSessionsForDisk(state.sessions)
    const fp = buildSessionWorkspacePayloadStateFingerprint(sessionsForPayloads)
    if (fp !== workspacePayloadFingerprintRef.current) {
      workspacePayloadFingerprintRef.current = fp
      persistChatSessionWorkspacePayloads({
        sessions: buildPersistableSessionWorkspacePayloads(sessionsForPayloads),
      })
    }
  }, [state])

  // ── 组件 unmount 兜底 ────────────────────────────────────────────────────
  useEffect(
    () => () => {
      const current = stateRef.current
      const sessions = getPersistableChatSessionsForDisk(current.sessions)
      for (const session of sessions) {
        saveSessionToDisk(session)
      }
      if (sessions.isEmpty) {
        return
      }
      const fp = buildSessionWorkspacePayloadStateFingerprint(sessions)
      if (fp !== workspacePayloadFingerprintRef.current) {
        workspacePayloadFingerprintRef.current = fp
        persistChatSessionWorkspacePayloads({
          sessions: buildPersistableSessionWorkspacePayloads(sessions),
        })
      }
    },
    [stateRef]
  )

  const handleBeforeUnload = useMemoizedFn((): void => {
    flushPendingStreamTextLatest.current?.()
    const current = stateRef.current
    const sessions = getPersistableChatSessionsForDisk(current.sessions)
    for (const session of sessions) {
      saveSessionToDiskSync(session)
    }
    if (sessions.isEmpty) {
      return
    }
    persistChatSessionWorkspacePayloadsSync({
      sessions: buildPersistableSessionWorkspacePayloads(sessions),
    })
  })

  // ── beforeunload 同步写盘 ─────────────────────────────────────────────────
  useEventListener('beforeunload', handleBeforeUnload)
}
