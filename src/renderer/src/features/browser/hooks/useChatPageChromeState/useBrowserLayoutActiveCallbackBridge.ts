import { useEffect } from 'react'

import { useLatest, useUnmount } from '@/hooks/generic'

export function useBrowserLayoutActiveCallbackBridge(
  isBrowserLayoutActive: boolean,
  onBrowserLayoutActiveChange?: (active: boolean) => void
): void {
  const onChangeLatest = useLatest(onBrowserLayoutActiveChange)

  useEffect(() => {
    onChangeLatest.current?.(isBrowserLayoutActive)
  }, [isBrowserLayoutActive, onChangeLatest])

  useUnmount(() => {
    onChangeLatest.current?.(false)
  })
}
