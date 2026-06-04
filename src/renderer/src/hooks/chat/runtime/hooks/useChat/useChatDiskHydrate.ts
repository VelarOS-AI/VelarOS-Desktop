import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { ThinkingDepth } from '@shared/types'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMonotonicAsyncRequest } from '@hooks/generic'

import { loadAllSessionsFromDisk } from '../../../state/session/chatSessionDiskIO'
import { sortSessions } from '../../../state/session/chatSessionPersistence'

interface UseChatDiskHydrateOptions {
  initiallyHydrated?: boolean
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
    if (initiallyHydrated) {
      return
    }

    const generation = startDiskSessionHydrate()

    void loadAllSessionsFromDisk(defaultRunStrategy)
      .then((diskState) => {
        if (!isDiskSessionHydrateGenerationActive(generation)) {
          return
        }

        if (!diskState) {
          return
        }

        setState((prev) => {
          const diskIds = new Set(diskState.sessions.map((s) => s.id))
          const onlyInMemory = prev.sessions.filter(
            (s) => !diskIds.has(s.id) && !s.messages.isEmpty,
          )
          const merged = sortSessions([...diskState.sessions, ...onlyInMemory])
          const hasActive = merged.some((s) => s.id === prev.activeSessionId)
          return {
            sessions: merged,
            activeSessionId: hasActive ? prev.activeSessionId : (merged[0]?.id ?? prev.activeSessionId),
          }
        })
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
