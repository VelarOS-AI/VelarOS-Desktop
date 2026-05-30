import type { BrowserSiteContext } from '@shared/types'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'

export interface UseWorkspaceSessionRootSwitcherOptions {
  browserSiteContext: Nullable<BrowserSiteContext>
  activeRootPath?: string
  leaveBrowserSite: () => Promise<void>
  setActiveRoot: (path: string) => Promise<void>
}

/**
 * 在单调代际下先离开浏览器站点，再可选设置活动根，
 * 避免重叠界面选择应用过期结果。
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
