/**
 * 域：renderer 侧**唯一写盘路径**（会话 / folder 注册表 / 工作区载荷）。
 *
 * ## 为什么订阅 store 而不是写在 effect 里
 * 订阅直接绑 zustand store，与 React 渲染批次解耦：流式结束这类关键落点必须在状态变更那一刻
 * 判定，等到下一次渲染提交才判定会漏掉「组件此刻没挂载」的会话（后台会话的答案就是这么丢的）。
 *
 * ## 四个写盘时机（各自独立判定，不能合并）
 *  1. **结构变化即时写**（`planImmediateChatSessionPersistence` 指纹）——新消息/回退这类不可
 *     重建的变更；
 *  2. **流式下降沿**（isStreaming true→false）——一次 run 的最终答案，同时刷工作区载荷；
 *  3. **folder 注册表指纹变化**——目录结构，与会话内容分表；
 *  4. **卸载/`beforeunload` 兜底**——前者异步全量，后者**必须同步**（渲染进程即将销毁，
 *     异步 IPC 送不达）。
 *
 * ## 磁盘水合前只登记基线，不写盘（关键不变量）
 * 三个判定都以 `diskSessionHydrated` 为闸：水合完成前内存里只有空壳/占位会话，此时任何一次
 * "变化"都会把**空状态覆盖回磁盘**——这是最坏失败模式（用户历史被清空）。所以未水合时只更新
 * 指纹基线，并记 `changedBeforeHydration`，等水合完成后补写一次。
 */
import { useEffect } from 'react'
import { useEventListener, useLatest, useMemoizedFn } from 'ahooks'

import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import {
  persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync,
} from '@/hooks/chat/runtime/ipc/chatPersistenceIpcEffects'
import { chatStore, type ChatStoreState } from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import {
  hasPendingComposerFiles,
  subscribeComposerPersistence,
} from '../../composer/composerPersistence'
import {
  saveFolderRegistryToDisk,
  saveFolderRegistryToDiskSync,
  saveSessionToDisk,
  saveSessionToDiskSync,
  serializeFolderRegistry,
} from '../../state/session/chatSessionDiskIO'
import {
  createImmediateChatSessionPersistenceFingerprint,
  getPersistableChatSessionsForDisk,
  planImmediateChatSessionPersistence,
  shouldPersistChatSessionToDisk,
} from '../../state/session/chatSessionPersistencePolicy.pure'
import {
  buildPersistableSessionWorkspacePayloads,
  buildSessionWorkspacePayloadStateFingerprint,
} from '../../state/session/chatSessionWorkspacePayloads'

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

interface FolderRegistryPersistenceTracker {
  fingerprint: string
  changedBeforeHydration: boolean
  initialized: boolean
  observed: boolean
}

interface FolderRegistryPersistenceInput {
  chat: ChatStoreState['chat']
  diskSessionHydrated: boolean
}

interface FolderRegistryPersistencePlan {
  tracker: FolderRegistryPersistenceTracker
  shouldWrite: boolean
}

function planFolderRegistryPersistence(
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

export function createChatPersistenceSubscription(
  onFolderRegistryWriteError: (error: unknown) => void
): ChatPersistenceSubscription {
  const fingerprint = createImmediateChatSessionPersistenceFingerprint()
  let previousState: ChatStoreState | undefined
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
    if (plan.shouldWrite)
      void saveFolderRegistryToDisk(state.chat).catch(onFolderRegistryWriteError)
  }

  // ── 关键结构变化即时写盘（磁盘水合完成前只登记基线，不写） ─────────────────────
  const evaluateImmediatePersistence = (state: ChatStoreState): void => {
    const ready = state.diskSessionHydrated
    const baselineOnly = !ready || !immediateInitialized
    const plan = planImmediateChatSessionPersistence(state.chat.sessions, immediateFingerprints, {
      baselineOnly,
      fingerprint,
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
    if (!state.diskSessionHydrated) return

    const persistableFinished = justFinished.filter(shouldPersistChatSessionToDisk)
    if (isEmpty(persistableFinished)) return

    for (const session of persistableFinished) {
      saveSessionToDisk(session)
    }

    payloadWriter.writeIfChanged(getPersistableChatSessionsForDisk(state.chat.sessions), false)
  }

  const evaluate = (state: ChatStoreState): void => {
    const previous = previousState
    previousState = state
    const hydrationChanged = previous?.diskSessionHydrated !== state.diskSessionHydrated
    // 排队/占位/版本通知不改变持久化输入；水合切换即使引用不变也必须重新判定。
    if (hydrationChanged || previous?.chat.sessions !== state.chat.sessions) {
      evaluateImmediatePersistence(state)
      evaluateStreamingFallingEdge(state)
    }
    if (
      hydrationChanged ||
      previous?.chat.folders !== state.chat.folders ||
      previous?.chat.activeFolderId !== state.chat.activeFolderId
    )
      evaluateFolderRegistryPersistence(state)
  }

  // 订阅时先跑一遍记录基线（等价于旧实现的挂载首轮 effect）。
  evaluate(chatStore.getState())
  const unsubscribe = chatStore.subscribe(evaluate)
  const composerTimers = new TimerScope({ name: 'composerPersistence' })
  let composerFlush: ReturnType<typeof composerTimers.after> | undefined
  const changedComposerScopes = new Set<string>()
  const unsubscribeComposer = subscribeComposerPersistence((scopeId) => {
    changedComposerScopes.add(scopeId)
    composerFlush ??= composerTimers.after(500, () => {
      composerFlush = undefined
      const state = chatStore.getState()
      if (!state.diskSessionHydrated) return
      const scopes = [...changedComposerScopes]
      changedComposerScopes.clear()
      for (const id of scopes) {
        const session = state.chat.sessions.find((item) => item.id === id)
        if (session && shouldPersistChatSessionToDisk(session)) saveSessionToDisk(session)
      }
    })
  })

  // ── Provider unmount 兜底：异步写全部 ───────────────────────────────────────
  const dispose = (): void => {
    unsubscribe()
    unsubscribeComposer()
    composerFlush?.cancel()
    const state = chatStore.getState()
    if (!state.diskSessionHydrated) return
    const sessions = getPersistableChatSessionsForDisk(state.chat.sessions)
    for (const session of sessions) {
      saveSessionToDisk(session)
    }
    if (state.diskSessionHydrated) {
      void saveFolderRegistryToDisk(state.chat).catch(onFolderRegistryWriteError)
    }
    payloadWriter.writeIfChanged(sessions, false)
  }

  return { dispose }
}

/** beforeunload 同步写全部（渲染进程即将销毁，异步 IPC 来不及送达）。 */
export function persistAllChatSessionsSync(): void {
  const state = chatStore.getState()
  if (!state.diskSessionHydrated) return
  const sessions = getPersistableChatSessionsForDisk(state.chat.sessions)
  const failures: unknown[] = []
  const writes = [
    ...sessions.map((session) => () => saveSessionToDiskSync(session)),
    () => saveFolderRegistryToDiskSync(state.chat),
  ]
  if (!isEmpty(sessions))
    writes.push(() =>
      persistChatSessionWorkspacePayloadsSync({
        sessions: buildPersistableSessionWorkspacePayloads(sessions),
      })
    )
  for (const write of writes) {
    try {
      write()
      // @arch-guard:suspend code-style/require-error-logging 理由：逐项尝试后统一抛出 AggregateError，保留全部真实保存错误。
    } catch (error) {
      failures.push(error)
    }
  }
  if (!isEmpty(failures)) throw new AggregateError(failures, 'Conversation persistence failed')
}

export function useChatPersistence(flushPendingStreamText?: () => void): void {
  const flushPendingStreamTextLatest = useLatest(flushPendingStreamText)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { locale } = useI18n()
  const reportFolderRegistryWriteError = useMemoizedFn((error: unknown): void => {
    messageLatest.current.error({
      title: tLatest.current('workspace.folderRegistrySaveFailed'),
      // 主进程挂了 i18n key 的写盘失败在这里翻译；没挂 key 的照旧回落原始 message。
      description:
        translateAppErrorMessage(locale, error) ||
        AppError.getMessage(error) ||
        tLatest.current('workspace.folderRegistrySaveFailedHint'),
    })
  })

  useEffect(() => {
    const subscription = createChatPersistenceSubscription(reportFolderRegistryWriteError)
    return () => {
      subscription.dispose()
    }
  }, [reportFolderRegistryWriteError])

  const handleBeforeUnload = useMemoizedFn((event: BeforeUnloadEvent): void => {
    if (hasPendingComposerFiles()) {
      event.preventDefault()
      event.returnValue = ''
      return
    }
    try {
      flushPendingStreamTextLatest.current?.()
      persistAllChatSessionsSync()
    } catch (error) {
      event.preventDefault()
      event.returnValue = ''
      Log.tag('chat-persistence').caught('窗口关闭前保存失败，保留会话供重试', error)
      messageLatest.current.error({
        title: tLatest.current('workspace.sessionSaveFailed'),
        description:
          translateAppErrorMessage(locale, error) ||
          tLatest.current('workspace.sessionSaveFailedHint'),
      })
    }
  })

  useEventListener('beforeunload', handleBeforeUnload)
}
