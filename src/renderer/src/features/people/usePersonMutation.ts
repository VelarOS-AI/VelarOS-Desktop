// 同一表单一次只提交一个成员变更；界面退出后不再交付迟到结果。
import { useEffect, useRef, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

export function usePersonMutation<T>(onSuccess: (value: T) => void): {
  busy: boolean
  error: Nullable<AppError>
  submit(operation: () => Promise<Result<T>>): Promise<void>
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
  const submit = async (operation: () => Promise<Result<T>>): Promise<void> => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const value = Result.unwrap(await operation())
      if (active.current) onSuccess(value)
    } catch (failure) {
      Log.tag('PersonMutation').caught('成员变更失败', failure)
      if (active.current) setError(AppError.from(failure, 'IPC'))
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }
  return { busy, error, submit }
}
