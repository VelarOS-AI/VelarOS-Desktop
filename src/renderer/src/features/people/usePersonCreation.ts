// 人员创建只提交一次入库请求；界面退出后不再交付迟到结果。
import { useEffect, useRef, useState } from 'react'
import type { Person, PersonCloneRequest, PersonCreateRequest } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

export function usePersonCreation(onCreated: (person: Person) => void): {
  busy: boolean
  error: Nullable<AppError>
  create(request: PersonCreateRequest | PersonCloneRequest): Promise<void>
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)
  const active = useRef(true)
  const pending = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const create = async (request: PersonCreateRequest | PersonCloneRequest): Promise<void> => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const person = Result.unwrap(
        'sourcePersonId' in request
          ? await rendererIpc.people.clonePerson(request)
          : await rendererIpc.people.createPerson(request)
      )
      if (active.current) onCreated(person)
    } catch (failure) {
      Log.tag('PersonCreation').caught('创建人员失败', failure)
      if (active.current) setError(AppError.from(failure, 'IPC'))
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }
  return { busy, error, create }
}
