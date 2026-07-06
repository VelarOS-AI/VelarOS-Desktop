/**
 * 会话持久化控制器 —— renderer 侧唯一写盘路径。
 *
 * 所有会话写盘调用收敛到本模块（saveSessionToDisk 只允许在这里出现）：
 *  1. store 订阅：关键会话结构变化（首条用户消息、交互等待、检查点结构）→ 异步写；
 *  2. store 订阅：isStreaming true → false（模型回复完成）→ 异步写 + workspace payloads；
 *  3. Provider unmount → 异步写全部；
 *  4. beforeunload → 同步写全部；
 *  5. {@link persistChatSessionToDiskNow} —— 局部更新后的显式写（调试 trace、思考翻译等）。
 *
 * 触发基于 chatStore.subscribe 而非 React effect，写盘时机不再依赖组件渲染批次；
 * 结构变化在 setState 当拍即可入盘，避免 HMR/重启发生在流结束前丢失当前轮次。
 */
import { useEffect } from 'react'

import {
  persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync,
} from '@hooks/chat/runtime/ipc/chatPersistenceIpcEffects'
import { chatStore, type ChatStoreState } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { flushDebugTracePersistenceNow } from '@hooks/debug/debugTracePersistence'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

import {
  saveFolderRegistryToDisk,
  saveFolderRegistryToDiskSync,
  saveSessionToDisk,
  saveSessionToDiskSync,
  serializeFolderRegistry,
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

/** 局部更新（调试 trace、思考翻译等）后的显式写盘；统一走持久化策略闸门。 */
export function persistChatSessionToDiskNow(session: ChatSession): void {
  if (!shouldPersistChatSessionToDisk(session)) return

  saveSessionToDisk(session)
}

/** folder 注册表指纹：folders 元数据或 activeFolderId 变化才重写整表。 */
function buildFolderRegistryFingerprint(state: ChatStoreState['chat']): string {
  const snapshot = serializeFolderRegistry(state)
  return JSON.stringify({ activeFolderId: snapshot.activeFolderId, folders: snapshot.folders })
}

export interface FolderRegistryPersistenceTracker {
  fingerprint: string
  initialized: boolean
}

export interface FolderRegistryPersistenceInput {
  chat: ChatStoreState['chat']
  diskSessionHydrated: boolean
}

export interface FolderRegistryPersistencePlan {
  tracker: FolderRegistryPersistenceTracker
  shouldWrite: boolean
}

export function planFolderRegistryPersistence(
  state: FolderRegistryPersistenceInput,
  tracker: FolderRegistryPersistenceTracker
): FolderRegistryPersistencePlan {
  const next = buildFolderRegistryFingerprint(state.chat)
  if (next === tracker.fingerprint) {
    if (state.diskSessionHydrated && !tracker.initialized) {
      return {
        tracker: {
          ...tracker,
          initialized: true,
        },
        shouldWrite: false,
      }
    }
    return { tracker, shouldWrite: false }
  }

  const nextTracker = { ...tracker, fingerprint: next }
  if (!state.diskSessionHydrated) return { tracker: nextTracker, shouldWrite: false }
  if (!nextTracker.initialized) {
    return {
      tracker: {
        ...nextTracker,
        initialized: true,
      },
      shouldWrite: false,
    }
  }
  if (state.chat.folders.isEmpty) return { tracker: nextTracker, shouldWrite: false }

  return { tracker: nextTracker, shouldWrite: true }
}

interface ChatPersistenceSubscription {
  dispose: () => void
}

/** workspace payloads 只在指纹变化时重写；async/sync 两条出口共享同一指纹。 */
function createWorkspacePayloadWriter(): {
  writeIfChanged: (sessions: ChatSession[], sync: boolean) => void
} {
  let fingerprint = ''

  return {
    writeIfChanged: (sessions: ChatSession[], sync: boolean): void => {
      if (sessions.isEmpty) return

      const next = buildSessionWorkspacePayloadStateFingerprint(sessions)
      if (next === fingerprint) return

      fingerprint = next
      const payloads = { sessions: buildPersistableSessionWorkspacePayloads(sessions) }
      if (sync) {
        persistChatSessionWorkspacePayloadsSync(payloads)
      } else {
        persistChatSessionWorkspacePayloads(payloads)
      }
    },
  }
}

function createChatPersistenceSubscription(): ChatPersistenceSubscription {
  let immediateFingerprints: Record<string, string> = {}
  let immediateInitialized = false
  let prevStreaming: Record<string, boolean> = {}
  let folderRegistryTracker: FolderRegistryPersistenceTracker = {
    fingerprint: '',
    initialized: false,
  }
  const payloadWriter = createWorkspacePayloadWriter()

  // ── folder 注册表：folders/activeFolderId 变化即整表重写（磁盘水合完成前只登记基线） ──
  const evaluateFolderRegistryPersistence = (state: ChatStoreState): void => {
    const plan = planFolderRegistryPersistence(state, folderRegistryTracker)
    folderRegistryTracker = plan.tracker
    if (plan.shouldWrite) saveFolderRegistryToDisk(state.chat)
  }

  // ── 关键结构变化即时写盘（磁盘水合完成前只登记基线，不写） ─────────────────────
  const evaluateImmediatePersistence = (state: ChatStoreState): void => {
    const ready = state.diskSessionHydrated
    const baselineOnly = !ready || !immediateInitialized
    const plan = planImmediateChatSessionPersistence(state.chat.sessions, immediateFingerprints, {
      baselineOnly,
    })
    immediateFingerprints = plan.fingerprints

    if (!ready) return

    if (!immediateInitialized) {
      immediateInitialized = true
      return
    }

    for (const session of plan.sessions) {
      saveSessionToDisk(session)
    }
  }

  // ── 检测 isStreaming: true → false，立即写盘 + workspace payloads ────────────
  const evaluateStreamingFallingEdge = (state: ChatStoreState): void => {
    const nextStreaming: Record<string, boolean> = {}
    const justFinished = state.chat.sessions.filter((session) => {
      nextStreaming[session.id] = session.isStreaming
      return !session.isStreaming && prevStreaming[session.id]
    })
    prevStreaming = nextStreaming

    const persistableFinished = justFinished.filter(shouldPersistChatSessionToDisk)
    if (persistableFinished.isEmpty) return

    for (const session of persistableFinished) {
      saveSessionToDisk(session)
    }

    payloadWriter.writeIfChanged(getPersistableChatSessionsForDisk(state.chat.sessions), false)
  }

  const evaluate = (state: ChatStoreState): void => {
    evaluateImmediatePersistence(state)
    evaluateStreamingFallingEdge(state)
    evaluateFolderRegistryPersistence(state)
  }

  // 订阅时先跑一遍记录基线（等价于旧实现的挂载首轮 effect）。
  evaluate(chatStore.getState())
  const unsubscribe = chatStore.subscribe(evaluate)

  // ── Provider unmount 兜底：异步写全部 ───────────────────────────────────────
  const dispose = (): void => {
    unsubscribe()
    flushDebugTracePersistenceNow()
    const state = chatStore.getState()
    const sessions = getPersistableChatSessionsForDisk(state.chat.sessions)
    for (const session of sessions) {
      saveSessionToDisk(session)
    }
    if (state.diskSessionHydrated && !state.chat.folders.isEmpty) {
      saveFolderRegistryToDisk(state.chat)
    }
    payloadWriter.writeIfChanged(sessions, false)
  }

  return { dispose }
}

/** beforeunload 同步写全部（渲染进程即将销毁，异步 IPC 来不及送达）。 */
function persistAllChatSessionsSync(): void {
  flushDebugTracePersistenceNow()
  const state = chatStore.getState()
  const sessions = getPersistableChatSessionsForDisk(state.chat.sessions)
  for (const session of sessions) {
    saveSessionToDiskSync(session)
  }
  if (state.diskSessionHydrated && !state.chat.folders.isEmpty) {
    saveFolderRegistryToDiskSync(state.chat)
  }
  if (sessions.isEmpty) return
  persistChatSessionWorkspacePayloadsSync({
    sessions: buildPersistableSessionWorkspacePayloads(sessions),
  })
}

export function useChatPersistence(flushPendingStreamText?: () => void): void {
  const flushPendingStreamTextLatest = useLatest(flushPendingStreamText)

  useEffect(() => {
    const subscription = createChatPersistenceSubscription()
    return () => {
      subscription.dispose()
    }
  }, [])

  const handleBeforeUnload = useMemoizedFn((): void => {
    flushPendingStreamTextLatest.current?.()
    persistAllChatSessionsSync()
  })

  useEventListener('beforeunload', handleBeforeUnload)
}
