import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { SessionMemoryCaptureState } from '@velaros/ipc'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface SessionMemoryCaptureControl {
  state: Nullable<SessionMemoryCaptureState>
  pending: boolean
  error: Nullable<string>
  setRecallEnabled: (enabled: boolean) => Promise<void>
  /** 选择与全局默认一致时清除会话覆盖值。 */
  setEnabled: (enabled: boolean) => Promise<void>
}

/** 当前任务独立选择是否使用已有记忆、是否保存本次会话。 */
export function useSessionMemoryCapture(sessionId: string): SessionMemoryCaptureControl {
  const { t } = useI18n()
  const scope = useMemo(() => ({ sessionId, request: 0, active: true }), [sessionId])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const [view, setView] = useState<{
    scope: typeof scope
    state: Nullable<SessionMemoryCaptureState>
    pending: boolean
    error: Nullable<string>
  }>({ scope, state: null, pending: false, error: null })
  const currentView =
    view.scope === scope ? view : { scope, state: null, pending: false, error: null }

  useEffect(() => {
    scope.active = true
    const refresh = async (): Promise<void> => {
      const request = ++scope.request
      try {
        const result = await rendererIpc.settings.getSessionMemoryCapture(sessionId)
        if (scope.active && currentScope.current === scope && request === scope.request)
          setView((previous) => ({
            scope,
            state: result.ok ? result.data : null,
            pending: previous.scope === scope && previous.pending,
            error: result.ok ? null : result.error.message,
          }))
      } catch (cause) {
        if (scope.active && currentScope.current === scope && request === scope.request)
          setView({
            scope,
            state: null,
            pending: false,
            error: cause instanceof Error ? cause.message : t('chat.sessionMemoryUpdateFailed'),
          })
      }
    }
    void refresh()
    const unsubscribe = rendererIpc.chat.onTurnContextChanged((event) => {
      if (event.sessionId === sessionId) void refresh()
    })
    return () => {
      scope.active = false
      unsubscribe()
    }
  }, [scope, sessionId, t])

  const update = useCallback(
    async (kind: 'capture' | 'recall', enabled: boolean): Promise<void> => {
      const request = ++scope.request
      const state = view.scope === scope ? view.state : null
      const globalEnabled =
        (kind === 'recall' ? state?.globalRecallEnabled : state?.globalEnabled) ?? true
      setView({ scope, state, pending: true, error: null })
      try {
        const result = await rendererIpc.settings.setSessionMemoryCapture(
          sessionId,
          enabled === globalEnabled ? null : enabled,
          kind
        )
        if (scope.active && currentScope.current === scope && request === scope.request)
          setView({
            scope,
            state: result.ok ? result.data : state,
            pending: false,
            error: result.ok ? null : result.error.message,
          })
      } catch (cause) {
        if (scope.active && currentScope.current === scope)
          setView({
            scope,
            state,
            pending: false,
            error: cause instanceof Error ? cause.message : t('chat.sessionMemoryUpdateFailed'),
          })
      } finally {
        if (scope.active && currentScope.current === scope)
          setView((previous) =>
            previous.scope === scope ? { ...previous, pending: false } : previous
          )
      }
    },
    [scope, sessionId, view, t]
  )

  return {
    state: currentView.state,
    pending: currentView.pending,
    error: currentView.error,
    setEnabled: (enabled) => update('capture', enabled),
    setRecallEnabled: (enabled) => update('recall', enabled),
  }
}
