// 人员目录以主进程持久化结果为准，过期账号和请求的响应不能覆盖当前界面。
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  PeopleCatalog,
  PersonCloneRequest,
  PersonCreateRequest,
  PersonTemplateSaveRequest,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface PeopleSnapshot {
  catalog: Nullable<PeopleCatalog>
  loading: boolean
  creating: boolean
  error: Nullable<AppError>
}

interface PeopleRequestOwner {
  request: symbol
  creating: boolean
}

const log = Log.tag('People')

export function usePeople(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<PeopleSnapshot>({
    catalog: null,
    loading: enabled,
    creating: false,
    error: null,
  })
  const currentOwner = useRef<Nullable<PeopleRequestOwner>>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!enabled || !owner) return
    const request = Symbol('people-catalog')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const catalog = Result.unwrap(await rendererIpc.people.getPeopleCatalog())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, catalog, loading: false, error: null }))
    } catch (error) {
      log.caught('Failed to load people', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) {
      currentOwner.current = null
      setSnapshot({ catalog: null, loading: false, creating: false, error: null })
      return
    }
    const reset = (): void => {
      currentOwner.current = { request: Symbol('people-account'), creating: false }
      setSnapshot({ catalog: null, loading: true, creating: false, error: null })
      void refresh()
    }
    reset()
    const unsubscribeChanged = rendererIpc.people.onPeopleChanged(() => void refresh())
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged(reset)
    const unsubscribeInvalidated = rendererIpc.app.account.onCloudAccountSessionInvalidated(() => {
      currentOwner.current = null
      setSnapshot({ catalog: null, loading: false, creating: false, error: null })
    })
    return () => {
      currentOwner.current = null
      unsubscribeChanged()
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [enabled, refresh])

  const perform = useCallback(
    async <T>(operation: () => Promise<T>): Promise<Nullable<T>> => {
      const owner = currentOwner.current
      if (!enabled || !owner || owner.creating) return null
      owner.creating = true
      setSnapshot((current) => ({ ...current, creating: true, error: null }))
      try {
        const result = await operation()
        if (currentOwner.current !== owner) return null
        await refresh()
        return currentOwner.current === owner ? result : null
      } catch (error) {
        log.caught('人员或模板操作失败', error)
        if (currentOwner.current === owner)
          setSnapshot((current) => ({ ...current, error: AppError.from(error, 'IPC') }))
        return null
      } finally {
        owner.creating = false
        if (currentOwner.current === owner)
          setSnapshot((current) => ({ ...current, creating: false }))
      }
    },
    [enabled, refresh]
  )

  const create = useCallback(
    (request: PersonCreateRequest) =>
      perform(async () => Result.unwrap(await rendererIpc.people.createPerson(request))),
    [perform]
  )
  const saveTemplate = useCallback(
    (request: PersonTemplateSaveRequest) =>
      perform(async () => Result.unwrap(await rendererIpc.people.savePersonTemplate(request))),
    [perform]
  )
  const clone = useCallback(
    (request: PersonCloneRequest) =>
      perform(async () => Result.unwrap(await rendererIpc.people.clonePerson(request))),
    [perform]
  )

  return {
    ...snapshot,
    catalog: enabled ? snapshot.catalog : null,
    loading: enabled && snapshot.loading,
    refresh,
    create,
    saveTemplate,
    clone,
  }
}
