// 本地成员目录以主进程回执为准，过期账号的读取不能覆盖当前界面。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Person } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface PeopleSnapshot {
  accountId: Nullable<string>
  people: Nullable<readonly Person[]>
  loading: boolean
  error: Nullable<AppError>
}

export function usePeople(accountId: Nullable<string>) {
  const [snapshot, setSnapshot] = useState<PeopleSnapshot>({
    accountId: null,
    people: null,
    loading: accountId !== null,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!accountId || !owner) return
    const request = Symbol('local-people')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const people = Result.unwrap(await rendererIpc.people.listPeople())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ accountId, people, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取本地成员失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [accountId])

  useEffect(() => {
    const invalidate = (): void => {
      currentOwner.current = null
      setSnapshot({ accountId: null, people: null, loading: false, error: null })
    }
    if (!accountId) {
      invalidate()
      return
    }
    currentOwner.current = { request: Symbol('people-account') }
    setSnapshot({ accountId, people: null, loading: true, error: null })
    void refresh()
    const unsubscribeChanged = rendererIpc.people.onPeopleChanged(() => void refresh())
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged((next) => {
      if (next.account.id !== accountId) invalidate()
    })
    const unsubscribeInvalidated =
      rendererIpc.app.account.onCloudAccountSessionInvalidated(invalidate)
    return () => {
      currentOwner.current = null
      unsubscribeChanged()
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [accountId, refresh])

  const current = snapshot.accountId === accountId
  return {
    people: current ? snapshot.people : null,
    loading: accountId !== null && (!current || snapshot.loading),
    error: current ? snapshot.error : null,
    refresh,
  }
}
