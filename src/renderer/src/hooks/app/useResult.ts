/**
 * useResult — 渲染层消费 Result<T> 的统一 hook
 *
 * 使用方式：
 *   const { run, loading, error } = useResult()
 *   await run(() => window.api.xxx(), (data) => setState(data))
 */

import { useCallback } from 'react'
import { Result } from '@shared/result'
import { AppError } from '@shared/error'
import type { SerializedError } from '@shared/error'
import useSetState from 'ahooks/lib/useSetState'

interface UseResultState {
  loading: boolean
  error: AppError | null
}

interface UseResultReturn extends UseResultState {
  run<T>(
    call: () => Promise<Result<T>>,
    onOk: (data: T) => void,
    onFail?: (err: AppError) => void
  ): Promise<void>
  clear(): void
}

function useResult(): UseResultReturn {
  const [state, setState] = useSetState<UseResultState>({
    loading: false,
    error: null,
  })

  const run = useCallback(async <T>(
    call: () => Promise<Result<T>>,
    onOk: (data: T) => void,
    onFail?: (err: AppError) => void,
  ): Promise<void> => {
    setState({ loading: true, error: null })
    try {
      const result = await call()
      Result.match(result, {
        ok: (data) => {
          setState({ loading: false })
          onOk(data)
        },
        fail: (err) => {
          setState({ loading: false, error: err })
          onFail?.(err)
        },
      })
    } catch (unexpectedError: unknown) {
      const appError = AppError.from(unexpectedError)
      setState({ loading: false, error: appError })
      onFail?.(appError)
    }
  }, [setState])

  const clear = useCallback((): void => {
    setState({ loading: false, error: null })
  }, [setState])

  return { ...state, run, clear }
}

/** IPC 返回值中的错误反序列化（preload 层透传的纯对象） */
const deserializeError = (raw: SerializedError): AppError => AppError.fromJSON(raw)

export { deserializeError, useResult }
