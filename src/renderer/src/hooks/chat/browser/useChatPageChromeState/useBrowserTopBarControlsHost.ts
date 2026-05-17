import { useEffect, useState } from 'react'

export function useBrowserTopBarControlsHost(elementId: string): Nullable<HTMLElement> {
  const [host, setHost] = useState<Nullable<HTMLElement>>(null)

  useEffect(() => {
    setHost(document.getElementById(elementId))
  }, [elementId])

  return host
}
