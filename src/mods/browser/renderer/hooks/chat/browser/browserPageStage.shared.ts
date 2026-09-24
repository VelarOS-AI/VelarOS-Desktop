import type { BrowserPageWindowState } from '@velaros-ai/velaros/browser/contracts'

export type BrowserViewMode = 'desktop' | 'mobile'

export type BrowserPageDisplayState = Pick<
  BrowserPageWindowState,
  'canGoBack' | 'canGoForward' | 'url' | 'title' | 'viewport'
>

export const EmptyBrowserPageState: BrowserPageDisplayState = {
  canGoBack: false,
  canGoForward: false,
  url: null,
  title: null,
  viewport: null,
}

/**
 * `<webview>` 元素上我们真正调用的那几格。全部可选是因为占位/未就绪的元素上这些方法还不存在，
 * 不是因为「可能没有」——Electron 的 webview 标签本身都有。
 */
export type BrowserWebviewElement = HTMLElement & {
  getWebContentsId: () => number
  getURL?: () => string
  executeJavaScript?: (code: string, userGesture?: boolean) => any | Promise<any>
  getZoomFactor?: () => number | Promise<number>
  insertCSS?: (css: string) => Promise<string>
  isLoading?: () => boolean
  loadURL?: (url: string) => Promise<void>
  removeInsertedCSS?: (key: string) => Promise<void>
  setZoomFactor?: (factor: number) => void | Promise<void>
  reload?: () => void
  openDevTools?: () => void
  closeDevTools?: () => void
  isDevToolsOpened?: () => boolean
}
