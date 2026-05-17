/**
 * useResult — 渲染层消费 Result<T> 的统一 hook
 *
 * 使用方式：
 *   const { run, loading, error } = useResult()
 *   await run(() => rendererIpc.xxx(), (data) => setState(data))
 */

import { useCallback } from 'react'
import { rendererIpc } from '@/ipc'

import type { SerializedError } from '@shared/error'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useMonotonicAsyncRequest, useSetState } from '@hooks/generic'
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

  const {
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start,
  } = useMonotonicAsyncRequest()

  const run = useCallback(
    async <T,>(
      call: () => Promise<Result<T>>,
      onOk: (data: T) => void,
      onFail?: (err: AppError) => void,
    ): Promise<void> => {
      const generation = start()
      setState({ loading: true, error: null })

      try {
        const result = await call()

        if (!isActive(generation)) {
          return
        }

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
        if (!isActive(generation)) {
          return
        }

        const appError = AppError.from(unexpectedError)
        setState({ loading: false, error: appError })
        onFail?.(appError)
      } finally {
        completeIfActive(generation)
      }
    },
    [completeIfActive, isActive, setState, start],
  )

  const clear = useCallback((): void => {
    abandonInFlightRequests()
    setState({ loading: false, error: null })
  }, [abandonInFlightRequests, setState])

  return { ...state, run, clear }
}

/** IPC 返回值中的错误反序列化（preload 层透传的纯对象） */
const deserializeError = (raw: SerializedError): AppError => AppError.fromJSON(raw)

export { deserializeError, useResult }
