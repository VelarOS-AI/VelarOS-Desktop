import { useEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  ensureCurrentChatSession,
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { useI18n } from '@/i18n/core/I18nContext'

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
  const { locale } = useI18n()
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
    const isActive = (): boolean => isDiskSessionHydrateGenerationActive(generation)
    const merge = new ChatDiskHydrationMerge(getChatState())
    const reportInteractionError = (error: unknown): void => {
      if (!isActive()) return
      messageLatest.current.error({
        title: tLatest.current('workspace.chatLoadFailed'),
        description: AppError.getMessage(error),
      })
    }

    void (async (): Promise<void> => {
      markChatStartup('chat-disk-hydrate:started')
      // folder 注册表持有成员分组与明确选择。
      const registry = await loadFolderRegistryFromDisk()
      markChatStartup('chat-folder-registry:loaded')
      if (!isActive()) return
      const startupState = await loadStartupSessionFromDisk(
        reportInteractionError,
        isActive,
        locale
      )
      if (!isActive()) return

      if (startupState) {
        setChatState((prev) =>
          merge.merge({
            current: prev,
            diskSessions: [startupState.session],
            registry,
          })
        )
        markChatStartup('chat-startup-session:committed-to-store')
      }

      const diskState = await loadAllSessionsFromDisk(reportInteractionError, isActive, locale)
      if (!isActive()) return

      if (!diskState) {
        if (registry) {
          setChatState((prev) =>
            merge.merge({
              current: prev,
              diskSessions: [],
              registry,
            })
          )
        }
        return
      }

      setChatState((prev) =>
        merge.merge({
          current: prev,
          diskSessions: diskState.sessions,
          registry,
        })
      )
      markChatStartup('chat-all-sessions:committed-to-store')
    })()
      .then(() => {
        if (!isActive()) return
        completeDiskSessionHydrateIfActive(generation, () => {
          setChatDiskSessionHydrated(true)
          ensureCurrentChatSession()
        })
      })
      .catch((error) => {
        if (!isActive()) return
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
    locale,
    messageLatest,
    tLatest,
    startDiskSessionHydrate,
  ])

  return isHydrated
}
