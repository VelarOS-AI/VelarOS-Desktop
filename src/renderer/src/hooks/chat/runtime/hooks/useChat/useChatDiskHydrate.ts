import { useEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { hydrateDebugTraceStoreFromSessions } from '@/hooks/debug/debugTraceSessionStore'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

import {
  loadAllSessionsFromDisk,
  loadFolderRegistryFromDisk,
  loadStartupSessionFromDisk,
} from '../../../state/session/chatSessionDiskIO'

import { ChatDiskHydrationMerge } from './chatDiskHydrateMerge.pure'

function markChatStartup(name: string): void {
  globalThis.performance?.mark(`velaros:${name}`)
}

export function useChatDiskHydrateEffect(): boolean {
  // 水合标记放 store：HMR 重挂载后不重复触发磁盘加载，依赖它的副作用也能拿到一致值。
  const isHydrated = useChatStore((state) => state.diskSessionHydrated)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const {
    abandonInFlightRequests: abandonDiskSessionHydrate,
    completeIfActive: completeDiskSessionHydrateIfActive,
    isActive: isDiskSessionHydrateGenerationActive,
    start: startDiskSessionHydrate,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (isHydrated) return

    const generation = startDiskSessionHydrate()
    const merge = new ChatDiskHydrationMerge(getChatState())
    const reportInteractionError = (error: unknown): void => {
      if (!isDiskSessionHydrateGenerationActive(generation)) return
      messageLatest.current.error({
        title: tLatest.current('workspace.chatLoadFailed'),
        description: AppError.getMessage(error),
      })
    }

    void (async (): Promise<void> => {
      markChatStartup('chat-disk-hydrate:started')
      // folder 注册表是 folder 元数据唯一落盘真值；缺失时 restore 内部回退成员分组兜底。
      const registry = await loadFolderRegistryFromDisk()
      markChatStartup('chat-folder-registry:loaded')
      const startupState = await loadStartupSessionFromDisk(reportInteractionError)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (startupState) {
        setChatState((prev) => {
          const next = merge.merge({
            current: prev,
            diskSessions: [startupState.session],
            activeMemberId: startupState.activeSessionId,
            registry,
          })
          queueMicrotask(() => hydrateDebugTraceStoreFromSessions(next.sessions))
          return next
        })
        markChatStartup('chat-startup-session:committed-to-store')
      }

      const diskState = await loadAllSessionsFromDisk(reportInteractionError)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (!diskState) {
        if (registry) {
          setChatState((prev) =>
            merge.merge({
              current: prev,
              diskSessions: [],
              activeMemberId: '',
              registry,
            })
          )
        }
        return
      }

      setChatState((prev) => {
        const next = merge.merge({
          current: prev,
          diskSessions: diskState.sessions,
          activeMemberId: diskState.activeSessionId,
          registry,
        })
        queueMicrotask(() => hydrateDebugTraceStoreFromSessions(next.sessions))
        return next
      })
      markChatStartup('chat-all-sessions:committed-to-store')
    })()
      .then(() => {
        completeDiskSessionHydrateIfActive(generation, () => setChatDiskSessionHydrated(true))
      })
      .catch((error) => {
        Log.tag('chat-persistence').error('useChatDiskHydrateEffect failed', { error })
        completeDiskSessionHydrateIfActive(generation, () => {
          messageLatest.current.error({
            title: tLatest.current('workspace.chatLoadFailed'),
            description: AppError.getMessage(error),
          })
        })
      })

    return (): void => {
      abandonDiskSessionHydrate()
    }
  }, [
    abandonDiskSessionHydrate,
    completeDiskSessionHydrateIfActive,
    isDiskSessionHydrateGenerationActive,
    isHydrated,
    messageLatest,
    tLatest,
    startDiskSessionHydrate,
  ])

  return isHydrated
}
