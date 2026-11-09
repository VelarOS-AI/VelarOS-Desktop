import type {
  BrowserPageWindowState,
  BrowserScreenshotArtifact,
} from '@velaros-ai/capabilities/browser/contracts'

export type BrowserViewMode = 'fullscreen' | 'desktop' | 'mobile'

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
 * 一次截屏的快门，像手机截屏：按下去页面白闪一下；截好了带上截图，舞台把它从整页缩进左下角的缩略图，
 * 停几秒自己滑走，点它打开截图。
 */
export interface BrowserScreenshotShutter {
  /** 每按一次换一个：动画按它从头来。 */
  id: number
  sessionId: string
  /** 还在截是 null。 */
  screenshot: Nullable<BrowserScreenshotArtifact>
  /** 截图进了聊天输入框；否则只存了盘。 */
  addedToComposer: boolean
}

/**
 * 截图期间盖在页面上的定格图：截整页、截区域、画元素编号时页面会一块块重画、闪编号，主进程先给截之前那一屏，
 * 界面盖好后回执 freezeId，截完主进程再叫拿掉。
 */
export interface BrowserPageCaptureFreeze {
  freezeId: string
  /** 截之前那一屏（JPEG data URL）。 */
  dataUrl: string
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
