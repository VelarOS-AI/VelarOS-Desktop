import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { ThinkingDepth } from '@velaros/core/types'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { hydrateDebugTraceStoreFromSessions } from '@hooks/debug/debugTraceSessionStore'
import { useMonotonicAsyncRequest } from '@hooks/generic'

import {
  loadAllSessionsFromDisk,
  loadStartupSessionFromDisk,
} from '../../../state/session/chatSessionDiskIO'
import { deriveFoldersFromSessions } from '../../../state/session/chatSessionState'

import { mergeDiskSessionsPreservingInMemory } from './chatDiskHydrateMerge.pure'

/** 由活跃成员会话推出活跃 folder id（成员的 folderId）。 */
function resolveActiveFolderId(
  prev: ChatState,
  sessions: readonly ChatSession[],
  activeMemberId: string
): string {
  return (
    sessions.find((session) => session.id === activeMemberId)?.folderId ||
    prev.activeFolderId ||
    sessions[0]?.folderId ||
    ''
  )
}

interface UseChatDiskHydrateOptions {
  initiallyHydrated?: boolean
}

function selectMergedActiveSessionId(
  prev: ChatState,
  merged: ChatSession[],
  preferredActiveSessionId: string
): string {
  if (merged.some((session) => session.id === preferredActiveSessionId)) return preferredActiveSessionId

  if (merged.some((session) => session.id === prev.activeFolderId)) return prev.activeFolderId

  return merged[0]?.id ?? prev.activeFolderId
}

export function useChatDiskHydrateEffect(
  defaultRunStrategy: ThinkingDepth,
  setState: Dispatch<SetStateAction<ChatState>>,
  options: UseChatDiskHydrateOptions = {}
): boolean {
  const initiallyHydrated = isTrue(options.initiallyHydrated)
  const [isHydrated, setIsHydrated] = useState(initiallyHydrated)
  const {
    abandonInFlightRequests: abandonDiskSessionHydrate,
    completeIfActive: completeDiskSessionHydrateIfActive,
    isActive: isDiskSessionHydrateGenerationActive,
    start: startDiskSessionHydrate,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (initiallyHydrated) return

    const generation = startDiskSessionHydrate()

    void (async (): Promise<void> => {
      const startupState = await loadStartupSessionFromDisk(defaultRunStrategy)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (startupState) {
        setState((prev) => {
          const merged = mergeDiskSessionsPreservingInMemory(prev, [startupState.session])
          queueMicrotask(() => {
            hydrateDebugTraceStoreFromSessions(merged)
          })
          const activeMemberId = selectMergedActiveSessionId(prev, merged, startupState.activeSessionId)
          return {
            ...prev,
            folders: deriveFoldersFromSessions(prev.folders, merged),
            sessions: merged,
            activeFolderId: resolveActiveFolderId(prev, merged, activeMemberId),
          }
        })
      }

      const diskState = await loadAllSessionsFromDisk(defaultRunStrategy)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      if (!diskState) return

      setState((prev) => {
        const merged = mergeDiskSessionsPreservingInMemory(prev, diskState.sessions)
        queueMicrotask(() => {
          hydrateDebugTraceStoreFromSessions(merged)
        })
        const activeMemberId = selectMergedActiveSessionId(prev, merged, prev.activeFolderId)
        return {
          ...prev,
          folders: deriveFoldersFromSessions(prev.folders, merged),
          sessions: merged,
          activeFolderId: resolveActiveFolderId(prev, merged, activeMemberId),
        }
      })
    })()
      .catch((error) => {
        Log.tag('chat-persistence').error('useChatDiskHydrateEffect failed', { error })
      })
      .finally(() => {
        completeDiskSessionHydrateIfActive(generation, () => {
          setIsHydrated(true)
        })
      })

    return (): void => {
      abandonDiskSessionHydrate()
    }
  }, [])

  return isHydrated
}
