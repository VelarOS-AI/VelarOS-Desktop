import { useEffect } from 'react'
import type { ChatFolderRegistrySnapshot, ThinkingDepth } from '@velaros-ai/agent/protocol'
import { isPresent, Log } from '@velaros-ai/core'

import { listFolderEngineMemberSessionIds } from '@shared/chat/folderExecutionBinding'
import {
  setChatDiskSessionHydrated,
  setChatState,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import type { ChatFolder, ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { hydrateDebugTraceStoreFromSessions } from '@hooks/debug/debugTraceSessionStore'
import { useMonotonicAsyncRequest } from '@hooks/generic'

import {
  loadAllSessionsFromDisk,
  loadFolderRegistryFromDisk,
  loadStartupSessionFromDisk,
} from '../../../state/session/chatSessionDiskIO'
import { restoreFoldersFromRegistry } from '../../../state/session/chatSessionState'

import { mergeDiskSessionsPreservingInMemory } from './chatDiskHydrateMerge.pure'

function markChatStartup(name: string): void {
  globalThis.performance?.mark(`velaros:${name}`)
}

function isGlobalRestorableFolder(folder: ChatFolder): boolean {
  return !isPresent(folder.archivedAt)
}

/** 活跃 folder：注册表记录优先，其次活跃成员的 folderId，最后回退首个 folder。 */
function resolveActiveFolderId(
  prev: ChatState,
  folders: readonly ChatFolder[],
  sessions: readonly ChatSession[],
  activeMemberId: string,
  registry: Nullable<ChatFolderRegistrySnapshot>
): string {
  const registryActiveFolderId = registry?.activeFolderId
  if (registry && !registryActiveFolderId) return ''
  if (
    registryActiveFolderId &&
    folders.some(
      (folder) => folder.id === registryActiveFolderId && isGlobalRestorableFolder(folder)
    )
  )
    return registryActiveFolderId

  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  const getGlobalFolderId = (folderId: string): string => {
    const folder = folderById.get(folderId)
    return folder && isGlobalRestorableFolder(folder) ? folder.id : ''
  }

  return (
    getGlobalFolderId(sessions.find((session) => session.id === activeMemberId)?.folderId ?? '') ||
    getGlobalFolderId(prev.activeFolderId) ||
    folders.find(isGlobalRestorableFolder)?.id ||
    ''
  )
}

function selectMergedActiveSessionId(
  prev: ChatState,
  merged: ChatSession[],
  preferredActiveSessionId: string
): string {
  if (merged.some((session) => session.id === preferredActiveSessionId))
    return preferredActiveSessionId

  if (merged.some((session) => session.id === prev.activeFolderId)) return prev.activeFolderId

  return merged[0]?.id ?? prev.activeFolderId
}

function buildHydratedChatStateFromDisk({
  prev,
  sessions,
  activeMemberId,
  registry,
}: {
  prev: ChatState
  sessions: ChatSession[]
  activeMemberId: string
  registry: Nullable<ChatFolderRegistrySnapshot>
}): ChatState {
  const folders = restoreFoldersFromRegistry(registry, sessions)
  return {
    ...prev,
    folders,
    sessions,
    activeFolderId: resolveActiveFolderId(prev, folders, sessions, activeMemberId, registry),
  }
}

export function useChatDiskHydrateEffect(defaultRunStrategy: ThinkingDepth): boolean {
  // 水合标记放 store：HMR 重挂载后不重复触发磁盘加载，依赖它的副作用也能拿到一致值。
  const isHydrated = useChatStore((state) => state.diskSessionHydrated)
  const {
    abandonInFlightRequests: abandonDiskSessionHydrate,
    completeIfActive: completeDiskSessionHydrateIfActive,
    isActive: isDiskSessionHydrateGenerationActive,
    start: startDiskSessionHydrate,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (isHydrated) return

    const generation = startDiskSessionHydrate()

    void (async (): Promise<void> => {
      markChatStartup('chat-disk-hydrate:started')
      // folder 注册表是 folder 元数据唯一落盘真值；缺失时 restore 内部回退成员分组兜底。
      const registry = await loadFolderRegistryFromDisk()
      const engineMemberSessionIds = new Set(
        registry?.folders.flatMap((folder) => listFolderEngineMemberSessionIds(folder)) ?? []
      )
      markChatStartup('chat-folder-registry:loaded')
      const startupState = await loadStartupSessionFromDisk(
        defaultRunStrategy,
        engineMemberSessionIds
      )
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (startupState) {
        setChatState((prev) => {
          const merged = mergeDiskSessionsPreservingInMemory(prev, [startupState.session])
          queueMicrotask(() => {
            hydrateDebugTraceStoreFromSessions(merged)
          })
          const activeMemberId = selectMergedActiveSessionId(
            prev,
            merged,
            startupState.activeSessionId
          )
          return buildHydratedChatStateFromDisk({
            prev,
            sessions: merged,
            activeMemberId,
            registry,
          })
        })
        markChatStartup('chat-startup-session:committed-to-store')
      }

      const diskState = await loadAllSessionsFromDisk(defaultRunStrategy, engineMemberSessionIds)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (!diskState) {
        if (registry) {
          setChatState((prev) =>
            buildHydratedChatStateFromDisk({
              prev,
              sessions: mergeDiskSessionsPreservingInMemory(prev, []),
              activeMemberId: '',
              registry,
            })
          )
        }
        return
      }

      setChatState((prev) => {
        const merged = mergeDiskSessionsPreservingInMemory(prev, diskState.sessions)
        queueMicrotask(() => {
          hydrateDebugTraceStoreFromSessions(merged)
        })
        const activeMemberId = selectMergedActiveSessionId(prev, merged, prev.activeFolderId)
        return buildHydratedChatStateFromDisk({
          prev,
          sessions: merged,
          activeMemberId,
          registry,
        })
      })
      markChatStartup('chat-all-sessions:committed-to-store')
    })()
      .catch((error) => {
        Log.tag('chat-persistence').error('useChatDiskHydrateEffect failed', { error })
      })
      .finally(() => {
        completeDiskSessionHydrateIfActive(generation, () => {
          setChatDiskSessionHydrated(true)
        })
      })

    return (): void => {
      abandonDiskSessionHydrate()
    }
  }, [
    abandonDiskSessionHydrate,
    completeDiskSessionHydrateIfActive,
    defaultRunStrategy,
    isDiskSessionHydrateGenerationActive,
    isHydrated,
    startDiskSessionHydrate,
  ])

  return isHydrated
}
