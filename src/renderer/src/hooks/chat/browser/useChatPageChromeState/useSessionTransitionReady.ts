import { useEffect, useRef, useState } from 'react'

import { useUnmount } from '@hooks/generic'

export function useSessionTransitionReady(): boolean {
  const [ready, setReady] = useState(false)
  const raf1Ref = useRef(0)
  const raf2Ref = useRef(0)

  useEffect(() => {
    raf1Ref.current = window.requestAnimationFrame(() => {
      raf2Ref.current = window.requestAnimationFrame(() => {
        setReady(true)
      })
    })
  }, [])

  useUnmount(() => {
    window.cancelAnimationFrame(raf1Ref.current)
    window.cancelAnimationFrame(raf2Ref.current)
  })

  return ready
}
