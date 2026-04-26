import { useEffect, useCallback, useRef } from 'react'

const MAX_HEIGHT = 150

export function useAutoResize(value: string): React.RefObject<HTMLTextAreaElement | null> {
  const ref = useRef<HTMLTextAreaElement>(null)

  const resize = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [ref])

  useEffect(() => {
    resize()
  }, [value, resize])

  return ref
}
