/**
 * 折叠/弹层显示用的「挂载 + 可见」两阶段状态，配合 CSS transition：关闭时先 visible=false，再在 duration 后 unmount。
 */
import { useUnmount } from 'ahooks'
import { useEffect, useRef, useState } from 'react'

export const DEFAULT_DISCLOSURE_PRESENCE_DURATION_MS = 220

export interface DisclosurePresenceState {
  mounted: boolean
  visible: boolean
}

interface DisclosurePresenceOptions {
  durationMs?: number
}

export function useDisclosurePresence(
  open: boolean,
  options: DisclosurePresenceOptions = {}
): DisclosurePresenceState {
  const durationMs = options.durationMs ?? DEFAULT_DISCLOSURE_PRESENCE_DURATION_MS
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(open)
  const closeTimerRef = useRef<number | null>(null)
  const frameRef = useRef<number | null>(null)

  useUnmount(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
    }
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current)
    }
  })

  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }

    if (open) {
      setMounted(true)
      // 双重 rAF：保证先提交 DOM 再将 visible 置 true，从而稳定触发入场过渡。
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = window.requestAnimationFrame(() => {
          setVisible(true)
          frameRef.current = null
        })
      })
      return
    }

    setVisible(false)
    closeTimerRef.current = window.setTimeout(() => {
      setMounted(false)
      closeTimerRef.current = null
    }, durationMs)
  }, [durationMs, open])

  return {
    mounted,
    visible,
  }
}
