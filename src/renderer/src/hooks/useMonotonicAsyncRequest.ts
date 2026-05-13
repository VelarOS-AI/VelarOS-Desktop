import { useRef, type MutableRefObject } from 'react'
import { useMemoizedFn } from '@hooks/ahooks'

export interface UseMonotonicAsyncRequestResult {
  /** Begin a logical async request generation; marks an in-flight refresh. */
  start: () => number
  /** True when `generation` matches the latest `start()` result. */
  isActive: (generation: number) => boolean
  /**
   * Clears in-flight marker and runs `finalize` only when no newer `start()` happened.
   * Use in `finally` so overlapping runs do not wipe loading/UI state belonging to newer work.
   */
  completeIfActive: (generation: number, finalize?: () => void) => void
  /** True while this gate's generation is open (between `start` and paired `completeIfActive`). */
  inFlightRef: MutableRefObject<boolean>
  /**
   * Advances generation and clears `inFlight` without attaching a tracked completion callback.
   * Use when cancelling a scope so stale completions are ignored (`completeIfActive` no-ops).
   */
  abandonInFlightRequests: () => void
}

/**
 * Request-generation guard for overlapping async refresh work (rapid params changes, broadcasts, etc.).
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