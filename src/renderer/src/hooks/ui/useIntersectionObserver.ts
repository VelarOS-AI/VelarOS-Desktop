import { useEffect, useRef, useState, type RefObject } from 'react'

export interface UseIntersectionObserverOptions extends IntersectionObserverInit {
  fallbackIsIntersecting?: boolean
  initialIsIntersecting?: boolean
}

export interface UseIntersectionObserverResult<T extends Element> {
  ref: RefObject<T | null>
  entry: IntersectionObserverEntry | null
  isIntersecting: boolean
}

function getThresholdKey(threshold: IntersectionObserverInit['threshold']): string {
  return Array.isArray(threshold) ? threshold.join(',') : String(threshold ?? 0)
}

export function useIntersectionObserver<T extends Element>({
  root = null,
  rootMargin = '0px',
  threshold = 0,
  fallbackIsIntersecting = true,
  initialIsIntersecting = false,
}: UseIntersectionObserverOptions = {}): UseIntersectionObserverResult<T> {
  const ref = useRef<T>(null)
  const [entry, setEntry] = useState<IntersectionObserverEntry | null>(null)
  const [isIntersecting, setIsIntersecting] = useState(initialIsIntersecting)
  const thresholdKey = getThresholdKey(threshold)

  useEffect(() => {
    const target = ref.current

    if (!target) {
      return undefined
    }

    if (typeof window === 'undefined' || !window.IntersectionObserver) {
      setEntry(null)
      setIsIntersecting(fallbackIsIntersecting)
      return undefined
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const nextEntry = entries[0] ?? null
        setEntry(nextEntry)
        setIsIntersecting(nextEntry?.isIntersecting ?? false)
      },
      { root, rootMargin, threshold }
    )

    observer.observe(target)

    return () => observer.disconnect()
  }, [fallbackIsIntersecting, root, rootMargin, thresholdKey])

  return { ref, entry, isIntersecting }
}
