import type { BrowserPageWindowState } from '@velaros-ai/browser/core/contracts'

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

export type BrowserWebviewElement = HTMLElement & {
  getWebContentsId: () => number
  getURL?: () => string
  executeJavaScript?: (code: string, userGesture?: boolean) => any | Promise<any>
  getZoomFactor?: () => number | Promise<number>
  insertCSS?: (css: string) => Promise<string>
  isLoading?: () => boolean
  removeInsertedCSS?: (key: string) => Promise<void>
  setZoomFactor?: (factor: number) => void | Promise<void>
}
