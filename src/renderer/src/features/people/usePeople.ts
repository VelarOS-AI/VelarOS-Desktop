// 本机成员目录以主进程回执为准，卸载或较旧请求的结果不能覆盖当前界面。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Person } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface PeopleSnapshot {
  people: Nullable<readonly Person[]>
  loading: boolean
  error: Nullable<AppError>
}

export function usePeople(enabled = true) {
  const [snapshot, setSnapshot] = useState<PeopleSnapshot>({
    people: null,
    loading: true,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('local-people')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const people = Result.unwrap(await rendererIpc.people.listPeople())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ people, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取本地成员失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    currentOwner.current = { request: Symbol('local-people-mount') }
    void refresh()
    const unsubscribe = rendererIpc.people.onPeopleChanged(() => void refresh())
    return () => {
      currentOwner.current = null
      unsubscribe()
    }
  }, [enabled, refresh])

  return { ...snapshot, refresh }
}
