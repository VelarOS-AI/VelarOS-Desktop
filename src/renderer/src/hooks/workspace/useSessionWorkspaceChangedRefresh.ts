import type { MutableRefObject } from 'react'

import { useEventListener, useMemoizedFn } from '@hooks/generic'

import {
  SESSION_WORKSPACE_CHANGED_EVENT,
  type SessionWorkspaceChangedEventDetail,
} from './sessionWorkspacePersistence'

export interface SessionWorkspaceChangedRefreshOptions {
  sessionId: string
  enabled?: boolean
  /** 为真时忽略广播触发的刷新，由主请求接管用户体验。 */
  refreshInFlightRef: MutableRefObject<boolean>
  refresh: () => void | Promise<void>
}

/** 订阅会话工作区水合广播，并触发当前作用域刷新。 */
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
