/**
 * 会话持久化控制器：渲染进程侧唯一写盘路径。
 *
 * 会话写盘集中在这里：状态订阅负责结构变化与流结束，组件卸载和页面卸载前事件负责兜底。
 * 订阅直接绑定全局状态仓库，避免依赖组件渲染批次。
 */
import { useEffect } from 'react'
import { isEmpty } from '@velaros-ai/core'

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
  changedBeforeHydration: boolean
  initialized: boolean
  observed: boolean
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
    const hydrationPlan: FolderRegistryPersistencePlan = {
      tracker: {
        ...tracker,
        changedBeforeHydration: false,
        initialized: true,
        observed: true,
      },
      shouldWrite: tracker.changedBeforeHydration,
    }
    if (state.diskSessionHydrated && !tracker.initialized) return hydrationPlan

    return {
      tracker: {
        ...tracker,
        observed: true,
      },
      shouldWrite: false,
    }
  }

  const nextTracker = {
    ...tracker,
    fingerprint: next,
    observed: true,
  }
  const deferredPlan: FolderRegistryPersistencePlan = {
    tracker: {
      ...nextTracker,
      changedBeforeHydration: tracker.observed,
    },
    shouldWrite: false,
  }
  if (!state.diskSessionHydrated) return deferredPlan

  const hydrationPlan: FolderRegistryPersistencePlan = {
    tracker: {
      ...nextTracker,
      changedBeforeHydration: false,
      initialized: true,
    },
    shouldWrite: tracker.changedBeforeHydration,
  }
  if (!nextTracker.initialized) return hydrationPlan

  return {
    tracker: {
      ...nextTracker,
      changedBeforeHydration: false,
    },
    shouldWrite: true,
  }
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
      if (isEmpty(sessions)) return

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
    changedBeforeHydration: false,
    initialized: false,
    observed: false,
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
    if (isEmpty(persistableFinished)) return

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
    if (state.diskSessionHydrated) {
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
  if (state.diskSessionHydrated) {
    saveFolderRegistryToDiskSync(state.chat)
  }
  if (isEmpty(sessions)) return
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
