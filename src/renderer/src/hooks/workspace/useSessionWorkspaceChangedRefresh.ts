import type { MutableRefObject } from 'react'

import { useEventListener, useMemoizedFn } from '@hooks/generic'

import {
  SESSION_WORKSPACE_CHANGED_EVENT,
  type SessionWorkspaceChangedEventDetail,
} from './sessionWorkspacePersistence'

export interface SessionWorkspaceChangedRefreshOptions {
  sessionId: string
  enabled?: boolean
  /** When true, ignores broadcast-triggered refresh (primary fetch owns UX). */
  refreshInFlightRef: MutableRefObject<boolean>
  refresh: () => void | Promise<void>
}

/** Subscribes to session workspace hydration broadcasts and kicks a scoped refresh. */
export function useSessionWorkspaceChangedRefresh(
  options: SessionWorkspaceChangedRefreshOptions,
): void {
  const { sessionId, enabled = true, refreshInFlightRef, refresh } = options

  const handler = useMemoizedFn((event: Event): void => {
    const detail = (event as CustomEvent<SessionWorkspaceChangedEventDetail>).detail
    if (detail.sessionId !== sessionId || refreshInFlightRef.current) {
      return
    }

    void refresh()
  })

  useEventListener(SESSION_WORKSPACE_CHANGED_EVENT, handler, { enable: enabled })
}
