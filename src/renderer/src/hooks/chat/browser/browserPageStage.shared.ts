import type { BrowserPageWindowState } from '@shared/types'

export type BrowserPageDisplayState = Pick<
  BrowserPageWindowState,
  'canGoBack' | 'canGoForward' | 'url' | 'title'
>

export const EmptyBrowserPageState: BrowserPageDisplayState = {
  canGoBack: false,
  canGoForward: false,
  url: null,
  title: null,
}

export type BrowserWebviewElement = HTMLElement & {
  getWebContentsId: () => number
  executeJavaScript?: (code: string, userGesture?: boolean) => unknown | Promise<unknown>
  getZoomFactor?: () => number | Promise<number>
  isLoading?: () => boolean
  setZoomFactor?: (factor: number) => void | Promise<void>
}
