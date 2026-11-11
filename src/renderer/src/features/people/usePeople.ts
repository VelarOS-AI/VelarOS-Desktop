// 简历与成员目录以主进程回执为准，过期账号的读取不能覆盖当前界面。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PeopleCatalog } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface PeopleSnapshot {
  catalog: Nullable<PeopleCatalog>
  loading: boolean
  error: Nullable<AppError>
}

export function usePeople(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<PeopleSnapshot>({
    catalog: null,
    loading: enabled,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!enabled || !owner) return
    const request = Symbol('people-catalog')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const catalog = Result.unwrap(await rendererIpc.people.getPeopleCatalog())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ catalog, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取人才目录失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) {
      currentOwner.current = null
      setSnapshot({ catalog: null, loading: false, error: null })
      return
    }
    const reset = (): void => {
      currentOwner.current = { request: Symbol('people-account') }
      setSnapshot({ catalog: null, loading: true, error: null })
      void refresh()
    }
    reset()
    const unsubscribeChanged = rendererIpc.people.onPeopleChanged(() => void refresh())
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged(reset)
    const unsubscribeInvalidated = rendererIpc.app.account.onCloudAccountSessionInvalidated(() => {
      currentOwner.current = null
      setSnapshot({ catalog: null, loading: false, error: null })
    })
    return () => {
      currentOwner.current = null
      unsubscribeChanged()
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [enabled, refresh])

  return {
    ...snapshot,
    catalog: enabled ? snapshot.catalog : null,
    loading: enabled && snapshot.loading,
    refresh,
  }
}
