/** 工作区概览读取、真实 Main 事实与当前成员的显式浏览器操作。 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'
import { useLatest } from 'ahooks'

import type { BrowserNavigationHistoryRestore } from '@velaros-ai/capabilities/browser/contracts'
import { Log } from '@velaros-ai/velaros/core'
import { createAbortError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './sessionWorkspace/hydrationIpc'
import {
  loadPersistedSessionWorkspace,
  type PersistedSessionWorkspace,
} from './sessionWorkspace/persistedWorkspace'
import { persistSessionWorkspaceOverview } from './sessionWorkspace/sessionSync'

interface UseSessionWorkspaceResult {
  overview: Nullable<DesktopSpaceOverview>
  persistedWorkspace: PersistedSessionWorkspace
  isMutating: boolean
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
}

interface SessionWorkspaceScope {
  sessionId: string
}

interface SessionWorkspaceViewState {
  scope: SessionWorkspaceScope
  overview: Nullable<DesktopSpaceOverview>
  persistedWorkspace: PersistedSessionWorkspace
}

interface WorkspaceMutation {
  scope: SessionWorkspaceScope
}

const log = Log.tag('session-workspace')

export function useSessionWorkspace(
  sessionId: string,
  refreshKey?: number
): UseSessionWorkspaceResult {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  const scope = useMemo<SessionWorkspaceScope>(() => ({ sessionId }), [sessionId])
  const committedScope = useRef<Nullable<SessionWorkspaceScope>>(null)
  const mutation = useRef<Nullable<WorkspaceMutation>>(null)
  const [mutatingRequest, setMutatingRequest] = useState<Nullable<WorkspaceMutation>>(null)
  const [viewState, setViewState] = useState<SessionWorkspaceViewState>(() => ({
    scope,
    overview: null,
    persistedWorkspace: loadPersistedSessionWorkspace(sessionId),
  }))
  const {
    isActive: isReadActive,
    start: startRead,
    abandonInFlightRequests: abandonReads,
  } = useMonotonicAsyncRequest()
  // 成员只在 commit 换代，放弃的新渲染不撤销旧页面；ABA 也不能复用旧概览。
  const activeViewState =
    viewState.scope === scope
      ? viewState
      : {
          scope,
          overview: null,
          persistedWorkspace: loadPersistedSessionWorkspace(sessionId),
        }

  useLayoutEffect(() => {
    committedScope.current = scope
    return () => {
      committedScope.current = null
      abandonReads()
      const pending = mutation.current
      if (pending?.scope === scope) {
        mutation.current = null
        setMutatingRequest((current) => (current === pending ? null : current))
      }
    }
  }, [abandonReads, scope])

  const publishMainOverview = useCallback(
    (
      overview: DesktopSpaceOverview,
      navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
    ): void => {
      if (committedScope.current !== scope) return
      abandonReads()
      setViewState({
        scope,
        overview,
        persistedWorkspace: persistSessionWorkspaceOverview(
          scope.sessionId,
          overview,
          navigationHistory
        ),
      })
    },
    [abandonReads, scope]
  )

  useEffect(
    () =>
      rendererIpc.browser.onBrowserSiteChanged((event) => {
        if (event.sessionId === scope.sessionId)
          publishMainOverview(event.overview, event.navigationHistory)
      }),
    [publishMainOverview, scope]
  )

  useEffect(
    () =>
      rendererIpc.project.onProjectRootsChanged((event) => {
        if (event.sessionId === scope.sessionId) publishMainOverview(event.overview)
      }),
    [publishMainOverview, scope]
  )

  const refresh = useCallback(
    async function refreshWorkspaceOverview(): Promise<void> {
      if (committedScope.current !== scope) return
      const generation = startRead()
      try {
        // hydrate 的共用 promise 不属于单个组件，撤销只约束本组件的发布。
        const overview = await ensureSessionWorkspaceHydratedWithIpc(scope.sessionId)
        if (committedScope.current !== scope || !isReadActive(generation)) return
        setViewState({
          scope,
          overview,
          persistedWorkspace: loadPersistedSessionWorkspace(scope.sessionId),
        })
      } catch (error) {
        log.caught('读取工作区概览失败', error, { sessionId: scope.sessionId })
        if (committedScope.current !== scope || !isReadActive(generation)) return
        if (error instanceof Error && error.name === 'AbortError') return
        messageLatest.current.error({
          title: tLatest.current('workspace.operationFailed'),
          description: translateAppErrorMessage(localeLatest.current, error),
          actionLabel: tLatest.current('common.refresh'),
          onAction: () => {
            void refreshWorkspaceOverview()
          },
        })
      }
    },
    [isReadActive, localeLatest, messageLatest, scope, startRead, tLatest]
  )

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  const mutateWorkspaceOverview = useCallback(
    async (sendMutation: () => Promise<DesktopSpaceOverview>): Promise<void> => {
      if (committedScope.current !== scope) throw createAbortError()
      const request: WorkspaceMutation = { scope }
      mutation.current = request
      setMutatingRequest(request)
      const generation = startRead()
      const assertCurrentMutation = (): void => {
        if (committedScope.current !== scope || mutation.current !== request)
          throw createAbortError()
      }
      try {
        const overview = await sendMutation()
        assertCurrentMutation()
        // 广播可代替旧读回执，但不能把 Main 已成功的本次写回执变成取消。
        if (isReadActive(generation)) publishMainOverview(overview)
      } catch (error) {
        log.caught('修改工作区失败', error, { sessionId: scope.sessionId })
        assertCurrentMutation()
        throw error
      } finally {
        if (mutation.current === request) {
          mutation.current = null
          setMutatingRequest((current) => (current === request ? null : current))
        }
      }
    },
    [isReadActive, publishMainOverview, scope, startRead]
  )

  const enterBrowserSite = useCallback(
    (url: string): Promise<void> =>
      mutateWorkspaceOverview(async (): Promise<DesktopSpaceOverview> =>
        Result.unwrap(await rendererIpc.browser.enterBrowserSite(scope.sessionId, url))
      ),
    [mutateWorkspaceOverview, scope]
  )
  const leaveBrowserSite = useCallback(
    (): Promise<void> =>
      mutateWorkspaceOverview(async (): Promise<DesktopSpaceOverview> =>
        Result.unwrap(await rendererIpc.browser.leaveBrowserSite(scope.sessionId))
      ),
    [mutateWorkspaceOverview, scope]
  )

  return {
    overview: activeViewState.overview,
    persistedWorkspace: activeViewState.persistedWorkspace,
    isMutating: mutatingRequest?.scope === scope,
    enterBrowserSite,
    leaveBrowserSite,
  }
}
