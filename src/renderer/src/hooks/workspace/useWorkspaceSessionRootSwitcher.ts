import type { BrowserSiteContext } from '@shared/types'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'

export interface UseWorkspaceSessionRootSwitcherOptions {
  browserSiteContext: BrowserSiteContext | null
  activeRootPath: string | undefined
  leaveBrowserSite: () => Promise<void>
  setActiveRoot: (path: string) => Promise<void>
}

/**
 * Sequences `leaveBrowserSite` then optional `setActiveRoot` under a monotonic generation
 * so overlapping UI selections do not apply stale results.
 */
export function useWorkspaceSessionRootSwitcher({
  browserSiteContext,
  activeRootPath,
  leaveBrowserSite,
  setActiveRoot,
}: UseWorkspaceSessionRootSwitcherOptions): {
  selectWorkspaceRootAndLeaveBrowserSite: (path: string) => Promise<void>
} {
  const leaveBrowserSiteLatest = useLatest(leaveBrowserSite)
  const setActiveRootLatest = useLatest(setActiveRoot)
  const { completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const selectWorkspaceRootAndLeaveBrowserSite = useMemoizedFn(async (path: string): Promise<void> => {
    const generation = start()
    const hadBrowserSite = !!browserSiteContext
    const shouldSwitchRoot = activeRootPath !== path

    try {
      if (hadBrowserSite) {
        await leaveBrowserSiteLatest.current()
      }

      if (!isActive(generation)) {
        return
      }

      if (shouldSwitchRoot) {
        await setActiveRootLatest.current(path)
      }
    } finally {
      completeIfActive(generation)
    }
  })

  return { selectWorkspaceRootAndLeaveBrowserSite }
}
