import { useLayoutEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

const log = Log.tag('browser-workspace-visibility')

/** 在懒加载网页舞台之前登记工作区，首次导航的临时后台页面也遵循前台状态。 */
export function useBrowserWorkspaceVisibility(sessionId: string, visible: boolean): void {
  useLayoutEffect(() => {
    if (!visible) return
    const sync = (nextVisible: boolean): void => {
      void rendererIpc.browser
        .setBrowserWorkspaceVisibility(sessionId, nextVisible)
        .then(Result.unwrap)
        .catch((error: unknown) => log.caught('浏览器工作区可见性同步失败', error, { sessionId }))
    }
    sync(true)
    return () => sync(false)
  }, [sessionId, visible])
}
