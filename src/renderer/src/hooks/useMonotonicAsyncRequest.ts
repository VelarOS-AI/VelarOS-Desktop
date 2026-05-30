import { type MutableRefObject,useRef } from 'react'

import { useMemoizedFn } from '@hooks/ahooks'

export interface UseMonotonicAsyncRequestResult {
  /** 开始一次逻辑异步请求代际，并标记刷新进行中。 */
  start: () => number
  /** 传入代际匹配最近一次开始结果时返回真。 */
  isActive: (generation: number) => boolean
  /**
   * 只有没有更新请求开始时，才清理进行中标记并运行收尾回调。
   * 放在最终清理中使用，避免重叠执行抹掉更新工作的加载或界面状态。
   */
  completeIfActive: (generation: number, finalize?: () => void) => void
  /** 当前闸门代际处于打开期间时为真，也就是开始和配对完成之间。 */
  inFlightRef: MutableRefObject<boolean>
  /**
   * 推进代际并清理进行中标记，不附加跟踪完成回调。
   * 取消作用域时使用，让过期完成被忽略。
   */
  abandonInFlightRequests: () => void
}

/**
 * 请求代际守卫，用于参数快速变化或广播触发导致的重叠异步刷新。
 */
export function useMonotonicAsyncRequest(): UseMonotonicAsyncRequestResult {
  const generationRef = useRef(0)
  const inFlightRef = useRef(false)

  const start = useMemoizedFn((): number => {
    generationRef.current += 1
    const nextGeneration = generationRef.current
    inFlightRef.current = true
    return nextGeneration
  })

  const isActive = useMemoizedFn((generation: number): boolean => generationRef.current === generation)

  const completeIfActive = useMemoizedFn(
    (generation: number, finalize?: () => void): void => {
      if (generationRef.current !== generation) {
        return
      }
      inFlightRef.current = false
      finalize?.()
    },
  )

  const abandonInFlightRequests = useMemoizedFn((): void => {
    generationRef.current += 1
    inFlightRef.current = false
  })

  return { start, isActive, completeIfActive, inFlightRef, abandonInFlightRequests }
}
