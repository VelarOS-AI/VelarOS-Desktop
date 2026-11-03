import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { getBrowserSiteName } from '../../utils/storage'

import type { BrowserServiceApi } from './BrowserService'

/** 画中画窗口的开关，由窗口层实现。 */
interface BackgroundPreviewWindows {
  /** 给浏览器会话开画中画，不抢焦点。 */
  show(sessionId: string, title: string): Promise<void>
  /** 关掉浏览器会话的画中画；没开着就什么都不做。 */
  close(sessionId: string): void
}

const log = Log.tag('BrowserBackgroundPreviews')

/**
 * 画中画跟着后台预览需求走：工作区不可见且后台页面存在时给它开画中画
 * （标题用会话标题，查不到用站点名）；后台页面关了（界面挂回、这一轮结束……），画中画跟着关。
 * 标题还没查回来、或画中画还在开的时候页面就关了，也不留下画中画。返回退订函数。
 */
export function linkPreviewsToBackgroundPages(deps: {
  browser: Pick<BrowserServiceApi, 'onBackgroundPreviewChanged' | 'getSite'>
  sessionTitle(sessionId: string): Promise<Nullable<string>>
  windows: BackgroundPreviewWindows
}): () => void {
  const open = new Set<string>()
  const show = async (sessionId: string): Promise<void> => {
    const site = deps.browser.getSite(sessionId)?.url
    const title =
      (await deps.sessionTitle(sessionId)) ?? (site ? getBrowserSiteName(site) : '浏览器')
    if (!open.has(sessionId)) return
    await deps.windows.show(sessionId, title)
    if (!open.has(sessionId)) deps.windows.close(sessionId)
  }
  return deps.browser.onBackgroundPreviewChanged((sessionId, opened) => {
    if (!opened) {
      open.delete(sessionId)
      deps.windows.close(sessionId)
      return
    }
    open.add(sessionId)
    show(sessionId).catch((error: unknown) =>
      log.warn('没能给后台页面开画中画', { sessionId, error: AppError.getMessage(error) })
    )
  })
}
