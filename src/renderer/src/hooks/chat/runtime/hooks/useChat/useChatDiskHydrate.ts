import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { TeamStrategy } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { loadAllSessionsFromDisk, sortSessions } from '../../../state/session/chatSessionState'

export function useChatDiskHydrateEffect(
  defaultTeamStrategy: TeamStrategy,
  setState: Dispatch<SetStateAction<ChatState>>
): boolean {
  const [isHydrated, setIsHydrated] = useState(false)
  const {
    abandonInFlightRequests: abandonDiskSessionHydrate,
    completeIfActive: completeDiskSessionHydrateIfActive,
    isActive: isDiskSessionHydrateGenerationActive,
    start: startDiskSessionHydrate,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    const generation = startDiskSessionHydrate()

    void loadAllSessionsFromDisk(defaultTeamStrategy)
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
            (s) => !diskIds.has(s.id) && s.messages.length > 0,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return isHydrated
}
