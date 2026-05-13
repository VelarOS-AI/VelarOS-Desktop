import { useEffect, useState } from 'react'

export function useBrowserTopBarControlsHost(elementId: string): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null)

  useEffect(() => {
    setHost(document.getElementById(elementId))
  }, [elementId])

  return host
}
