/**
 * useChatPersistence — 写入触发钩子
 *
 * 写入时机：
 *  1. 关键会话结构变化（首条用户消息、交互等待、检查点/分支结构）→ 异步写磁盘
 *  2. isStreaming: true → false（模型回复完成）→ 异步写磁盘
 *  3. 组件 unmount → 异步写磁盘
 *  4. beforeunload → 同步写磁盘（所有 session）
 */
import { useEffect, useRef } from 'react'

import {
  persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync,
} from '@hooks/chat/runtime/ipc/chatPersistenceIpcEffects'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { flushDebugTracePersistenceNow } from '@hooks/debug/debugTracePersistence'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

import {
  saveSessionToDisk,
  saveSessionToDiskSync,
} from '../../state/session/chatSessionDiskIO'
import {
  getPersistableChatSessionsForDisk,
  planImmediateChatSessionPersistence,
  shouldPersistChatSessionToDisk,
} from '../../state/session/chatSessionPersistencePolicy.pure'
import {
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
} from '../../state/session/chatSessionState'

interface ChatStateRef {
  current: ChatState
}

interface UseChatPersistenceOptions {
  immediatePersistenceReady?: boolean
}

export function useChatPersistence(
  state: ChatState,
  stateRef: ChatStateRef,
  flushPendingStreamText?: () => void,
  options: UseChatPersistenceOptions = {}
): void {
  const immediatePersistenceFingerprintRef = useRef<Record<string, string>>({})
  const immediatePersistenceInitializedRef = useRef(false)
  const workspacePayloadFingerprintRef = useRef('')
  const prevStreamingRef = useRef<Record<string, boolean>>({})
  const flushPendingStreamTextLatest = useLatest(flushPendingStreamText)
  const immediatePersistenceReady = options.immediatePersistenceReady ?? true

  // ── 关键结构变化即时写盘，防止重启 / HMR 发生在流结束前导致当前轮次丢失 ─────────────
  useEffect(() => {
    const baselineOnly =
      !immediatePersistenceReady || !immediatePersistenceInitializedRef.current
    const plan = planImmediateChatSessionPersistence(
      state.sessions,
      immediatePersistenceFingerprintRef.current,
      { baselineOnly }
    )
    immediatePersistenceFingerprintRef.current = plan.fingerprints

    if (!immediatePersistenceReady) return

    if (!immediatePersistenceInitializedRef.current) {
      immediatePersistenceInitializedRef.current = true
      return
    }

    for (const session of plan.sessions) {
      saveSessionToDisk(session, { activeSessionId: state.activeSessionId })
    }
  }, [immediatePersistenceReady, state.activeSessionId, state.sessions])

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
      saveSessionToDisk(session, { activeSessionId: state.activeSessionId })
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
      flushDebugTracePersistenceNow()
      const current = stateRef.current
      const sessions = getPersistableChatSessionsForDisk(current.sessions)
      for (const session of sessions) {
        saveSessionToDisk(session, { activeSessionId: current.activeSessionId })
      }
      if (sessions.isEmpty) return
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
    flushDebugTracePersistenceNow()
    const current = stateRef.current
    const sessions = getPersistableChatSessionsForDisk(current.sessions)
    for (const session of sessions) {
      saveSessionToDiskSync(session, { activeSessionId: current.activeSessionId })
    }
    if (sessions.isEmpty) return
    persistChatSessionWorkspacePayloadsSync({
      sessions: buildPersistableSessionWorkspacePayloads(sessions),
    })
  })

  // ── beforeunload 同步写盘 ─────────────────────────────────────────────────
  useEventListener('beforeunload', handleBeforeUnload)
}
