import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { ThinkingDepth } from '@velaros/core/types'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMonotonicAsyncRequest } from '@hooks/generic'

import {
  loadAllSessionsFromDisk,
  loadStartupSessionFromDisk,
} from '../../../state/session/chatSessionDiskIO'
import { sortSessions } from '../../../state/session/chatSessionPersistence'
import { hydrateDebugTraceStoreFromSessions } from '@hooks/debug/debugTraceSessionStore'

interface UseChatDiskHydrateOptions {
  initiallyHydrated?: boolean
}

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV) return

  performance.mark(`velaros:${label}`)
}

function shouldKeepInMemorySession(
  inMemorySession: ChatSession,
  diskSession: ChatSession
): boolean {
  if (inMemorySession.isStreaming) return true
  if (inMemorySession.runtime.status === 'awaiting-confirmation') return true
  if (inMemorySession.runtime.status === 'awaiting-input') return true
  return inMemorySession.updatedAt > diskSession.updatedAt
}

function mergeDiskSessionsPreservingInMemory(
  prev: ChatState,
  diskSessions: ChatSession[]
): ChatSession[] {
  const previousById = new Map(prev.sessions.map((session) => [session.id, session]))
  const diskIds = new Set(diskSessions.map((session) => session.id))
  const mergedDiskSessions = diskSessions.map((diskSession) => {
    const inMemorySession = previousById.get(diskSession.id)
    return inMemorySession && shouldKeepInMemorySession(inMemorySession, diskSession)
      ? inMemorySession
      : diskSession
  })
  const onlyInMemory = prev.sessions.filter(
    (session) => !diskIds.has(session.id) && !session.messages.isEmpty
  )
  return sortSessions([...mergedDiskSessions, ...onlyInMemory])
}

function selectMergedActiveSessionId(
  prev: ChatState,
  merged: ChatSession[],
  preferredActiveSessionId: string
): string {
  if (merged.some((session) => session.id === preferredActiveSessionId)) {
    return preferredActiveSessionId
  }

  if (merged.some((session) => session.id === prev.activeSessionId)) {
    return prev.activeSessionId
  }

  return merged[0]?.id ?? prev.activeSessionId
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

    markStartupTiming('chat-disk-hydrate:start')
    void (async (): Promise<void> => {
      const startupState = await loadStartupSessionFromDisk(defaultRunStrategy)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      markStartupTiming(
        startupState ? 'chat-disk-hydrate:active-loaded' : 'chat-disk-hydrate:active-empty'
      )

      if (startupState) {
        setState((prev) => {
          const merged = mergeDiskSessionsPreservingInMemory(prev, [startupState.session])
          queueMicrotask(() => {
            hydrateDebugTraceStoreFromSessions(merged)
          })
          return {
            sessions: merged,
            activeSessionId: selectMergedActiveSessionId(
              prev,
              merged,
              startupState.activeSessionId
            ),
          }
        })
      }

      markStartupTiming('chat-disk-hydrate:all-start')
      const diskState = await loadAllSessionsFromDisk(defaultRunStrategy)
      if (!isDiskSessionHydrateGenerationActive(generation)) return

      markStartupTiming(
        diskState ? 'chat-disk-hydrate:all-loaded' : 'chat-disk-hydrate:all-empty'
      )
      if (!diskState) return

      setState((prev) => {
        const merged = mergeDiskSessionsPreservingInMemory(prev, diskState.sessions)
        queueMicrotask(() => {
          hydrateDebugTraceStoreFromSessions(merged)
        })
        return {
          sessions: merged,
          activeSessionId: selectMergedActiveSessionId(prev, merged, prev.activeSessionId),
        }
      })
    })()
      .catch((error) => {
        Log.tag('chat-persistence').error('useChatDiskHydrateEffect failed', { error })
      })
      .finally(() => {
        completeDiskSessionHydrateIfActive(generation, () => {
          markStartupTiming('chat-disk-hydrate:done')
          setIsHydrated(true)
        })
      })

    return (): void => {
      abandonDiskSessionHydrate()
    }
  }, [])

  return isHydrated
}
