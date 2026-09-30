import { useRef } from 'react'

import { useMemoizedFn } from '@/hooks/ahooks'

interface UseMonotonicAsyncRequestResult {
  /** 开始一次逻辑异步请求代际。 */
  start: () => number
  /** 传入代际匹配最近一次开始结果时返回真。 */
  isActive: (generation: number) => boolean
  /**
   * 只有没有更新请求开始时，才运行收尾回调。
   * 放在最终清理中使用，避免重叠执行抹掉更新工作的加载或界面状态。
   */
  completeIfActive: (generation: number, finalize?: () => void) => void
  /**
   * 推进代际，不附加跟踪完成回调。
   * 取消作用域时使用，让过期完成被忽略。
   */
  abandonInFlightRequests: () => void
}

/**
 * 请求代际守卫，用于参数快速变化或广播触发导致的重叠异步刷新。
 */
export function useMonotonicAsyncRequest(): UseMonotonicAsyncRequestResult {
  const generationRef = useRef(0)

  const start = useMemoizedFn((): number => {
    generationRef.current += 1
    return generationRef.current
  })

  const isActive = useMemoizedFn(
    (generation: number): boolean => generationRef.current === generation
  )

  const completeIfActive = useMemoizedFn((generation: number, finalize?: () => void): void => {
    if (generationRef.current !== generation) return
    finalize?.()
  })

  const abandonInFlightRequests = useMemoizedFn((): void => {
    generationRef.current += 1
  })

  return { start, isActive, completeIfActive, abandonInFlightRequests }
}
