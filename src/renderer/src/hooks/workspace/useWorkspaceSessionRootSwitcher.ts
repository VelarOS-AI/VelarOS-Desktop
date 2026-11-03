import { useLatest, useMemoizedFn } from 'ahooks'

import { Log } from '@velaros-ai/velaros/core'
import type { BrowserSiteContext } from '@velaros-ai/velaros/browser/contracts'

import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'

const log = Log.tag('workspace-session-root-switcher')

interface UseWorkspaceSessionRootSwitcherOptions {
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

  const selectWorkspaceRootAndLeaveBrowserSite = useMemoizedFn(
    async (path: string): Promise<void> => {
      const generation = start()
      const hadBrowserSite = !!browserSiteContext
      const shouldSwitchRoot = activeRootPath !== path

      try {
        if (hadBrowserSite) {
          await leaveBrowserSiteLatest.current()
        }

        if (!isActive(generation)) return

        if (shouldSwitchRoot) {
          await setActiveRootLatest.current(path)
        }
      } catch (error) {
        // 切换是尽力而为的 UI 动作：失败只记日志，界面保持原状，不打断用户流程。
        log.warn('切换工作区根失败', { path, error })
      } finally {
        completeIfActive(generation)
      }
    }
  )

  return { selectWorkspaceRootAndLeaveBrowserSite }
}
