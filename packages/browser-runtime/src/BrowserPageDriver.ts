import type electron from 'electron'

import type {
  BrowserClickCoordinatesOptions,
  BrowserDragCoordinatesOptions,
  BrowserEmulationOptions,
  BrowserGeolocationState,
  BrowserMoveMouseOptions,
  BrowserNetworkControlOptions,
  BrowserNetworkRequestDetailsOptions,
  BrowserNetworkRequestDetailsResult,
  BrowserNetworkResponseBodyOptions,
  BrowserOriginStorage,
  BrowserPageDiagnosticEntry,
  BrowserPageTargetInfo,
  BrowserPressKeyOptions,
  BrowserScreenshotCaptureRegion,
  BrowserScreenshotMetadata,
  BrowserScreenshotRect,
  BrowserSwitchPageTargetOptions,
  BrowserTypeTextOptions,
  BrowserViewportOptions,
} from '@velaros/core/types'

export type BrowserPageDriverKind = 'webview' | 'external'

export interface BrowserPageDriverState {
  url: string
  title: string
}

export interface BrowserPageDriverScreenshotOptions {
  mode: 'viewport' | 'full-page' | 'region'
  metadata: BrowserScreenshotMetadata
  clip?: LooseOptional<BrowserScreenshotRect>
  maxWidth?: LooseOptional<number>
  maxHeight?: LooseOptional<number>
}

export interface BrowserPageDriverScreenshot {
  bytes: Buffer
  capture: BrowserScreenshotCaptureRegion
}

export interface BrowserPageDriverFileInputOptions {
  selector: string
  files: string[]
}

export interface BrowserPageDriverPdfOptions {
  printBackground: boolean
}

export interface BrowserPageDriverFetchResourceOptions {
  url: string
  referer?: LooseOptional<string>
}

export interface BrowserPageDriverFetchResourceResult {
  ok: boolean
  status: number
  mimeType: Nullable<string>
  contentLength?: LooseOptional<number>
  bytes: Buffer
}

export interface BrowserPageDriverDiagnosticsOptions {
  limit: number
  clear?: boolean
}

export interface BrowserPageDriverCookie {
  name: string
  value: string
  domain?: LooseOptional<string>
  path?: LooseOptional<string>
  expires?: LooseOptional<number>
  size?: LooseOptional<number>
  httpOnly?: LooseOptional<boolean>
  secure?: LooseOptional<boolean>
  session?: LooseOptional<boolean>
  sameSite?: LooseOptional<string>
}

export interface BrowserPageDriverCookieOptions {
  scope?: LooseOptional<'current-url' | 'all'>
}

export interface BrowserPageDriverStorageOriginOptions {
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  limit: number
  maxValueChars: number
}

export interface BrowserPageDriverNetworkControlState {
  offline: boolean
  extraHTTPHeaders: Record<string, string>
  blockedURLPatterns: string[]
  blockedResourceTypes: string[]
  mockResponses: NonNullable<BrowserNetworkControlOptions['mockResponses']>
}

export interface BrowserPageDriverNetworkResponseBodyResult {
  requestId: string
  body: string
  base64Encoded: boolean
  bodyLength: number
  returnedChars: number
  bodyTruncated: boolean
}

export type BrowserPageDriverNetworkRequestDetailsResult = Omit<
  BrowserNetworkRequestDetailsResult,
  'url' | 'capturedAt'
>

export interface BrowserPageDriverNetworkIdleOptions {
  idleMs: number
  timeoutMs: number
}

export interface BrowserPageDriverEmulationState {
  colorScheme: 'light' | 'dark' | 'no-preference'
  reducedMotion: 'reduce' | 'no-preference'
  timezoneId: Nullable<string>
  locale: Nullable<string>
  geolocation: Nullable<BrowserGeolocationState>
}

export interface BrowserPageDriverDownloadItem {
  getFilename(): string
  getMimeType(): string
  getTotalBytes(): number
  getReceivedBytes(): number
  getSavePath(): string
  pause(): void
  cancel(): void
  setSavePath(path: string): void
  resume(): void
  once(event: 'done', listener: (_event: unknown, state: string) => void): unknown
}

export interface BrowserPageDriverDownloadEvent {
  url: Nullable<string>
  item: BrowserPageDriverDownloadItem
}

export type BrowserPageDriverDownloadListener = (
  event: BrowserPageDriverDownloadEvent
) => void

export interface BrowserPageDriver {
  kind: BrowserPageDriverKind
  executeJavaScript<T = unknown>(script: string, userGesture?: boolean): Promise<T>
  navigateTo(url: string): Promise<BrowserPageDriverState>
  refreshPageState(): Promise<BrowserPageDriverState>
  bringToFront(): Promise<void>
  captureScreenshot?(
    options: BrowserPageDriverScreenshotOptions
  ): Promise<BrowserPageDriverScreenshot>
  typeText?(options: BrowserTypeTextOptions): Promise<void>
  pressKey?(options: BrowserPressKeyOptions): Promise<void>
  moveMouse?(options: BrowserMoveMouseOptions): Promise<void>
  clickCoordinates?(options: BrowserClickCoordinatesOptions): Promise<void>
  dragCoordinates?(options: BrowserDragCoordinatesOptions): Promise<void>
  setViewport?(options: BrowserViewportOptions): Promise<void>
  setFileInputFiles?(options: BrowserPageDriverFileInputOptions): Promise<boolean>
  printToPdf?(options: BrowserPageDriverPdfOptions): Promise<Buffer>
  fetchResource?(
    options: BrowserPageDriverFetchResourceOptions
  ): Promise<BrowserPageDriverFetchResourceResult>
  getPageZoomFactor?(): number
  setPageZoomFactor?(zoomFactor: number): Promise<void>
  readDiagnostics?(options: BrowserPageDriverDiagnosticsOptions): BrowserPageDiagnosticEntry[]
  listPageTargets?(): Promise<BrowserPageTargetInfo[]>
  switchPageTarget?(options: BrowserSwitchPageTargetOptions): Promise<BrowserPageDriver>
  onDownload?(listener: BrowserPageDriverDownloadListener): () => void
  grantPermissions?(permissions: string[], origin?: LooseOptional<string>): Promise<void>
  readCookies?(options?: BrowserPageDriverCookieOptions): Promise<BrowserPageDriverCookie[]>
  readStorageOrigins?(
    options: BrowserPageDriverStorageOriginOptions
  ): Promise<BrowserOriginStorage[]>
  configureNetwork?(
    options: BrowserNetworkControlOptions
  ): Promise<BrowserPageDriverNetworkControlState>
  readNetworkResponseBody?(
    options: BrowserNetworkResponseBodyOptions
  ): Promise<BrowserPageDriverNetworkResponseBodyResult>
  readNetworkRequestDetails?(
    options: BrowserNetworkRequestDetailsOptions
  ): Promise<BrowserPageDriverNetworkRequestDetailsResult>
  waitForNetworkIdle?(options: BrowserPageDriverNetworkIdleOptions): Promise<void>
  configureEmulation?(
    options: BrowserEmulationOptions
  ): Promise<BrowserPageDriverEmulationState>
  getURL(): string
  getTitle(): string
  isDestroyed(): boolean
  dispose?(): void
}

export interface BrowserPageDriverFactoryInput {
  sessionId: string
  webContents: electron.WebContents
}

export type BrowserPageDriverFactory = (input: BrowserPageDriverFactoryInput) => BrowserPageDriver

class ElectronWebContentsBrowserPageDriver implements BrowserPageDriver {
  public readonly kind = 'webview'

  constructor(private readonly webContents: electron.WebContents) {}

  public executeJavaScript<T = unknown>(script: string, userGesture?: boolean): Promise<T> {
    return this.webContents.executeJavaScript(script, userGesture) as Promise<T>
  }

  public async navigateTo(url: string): Promise<BrowserPageDriverState> {
    await this.webContents.loadURL(url)
    return this.refreshPageState()
  }

  public refreshPageState(): Promise<BrowserPageDriverState> {
    return Promise.resolve({
      url: this.getURL(),
      title: this.getTitle(),
    })
  }

  public bringToFront(): Promise<void> {
    this.webContents.focus()
    return Promise.resolve()
  }

  public clickCoordinates(options: BrowserClickCoordinatesOptions): Promise<void> {
    const x = Math.round(options.x)
    const y = Math.round(options.y)
    const button = options.button ?? 'left'
    const clickCount = Math.max(1, Math.round(options.clickCount ?? 1))
    this.webContents.focus()
    this.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button,
      clickCount,
    })
    this.webContents.sendInputEvent({
      type: 'mouseDown',
      x,
      y,
      button,
      clickCount,
    })
    this.webContents.sendInputEvent({
      type: 'mouseUp',
      x,
      y,
      button,
      clickCount,
    })
    return Promise.resolve()
  }

  public moveMouse(options: BrowserMoveMouseOptions): Promise<void> {
    const x = Math.round(options.x)
    const y = Math.round(options.y)
    this.webContents.focus()
    this.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
    return Promise.resolve()
  }

  public dragCoordinates(options: BrowserDragCoordinatesOptions): Promise<void> {
    const startX = Math.round(options.startX)
    const startY = Math.round(options.startY)
    const endX = Math.round(options.endX)
    const endY = Math.round(options.endY)
    const steps = Math.max(1, Math.round(options.steps ?? 10))

    this.webContents.focus()
    this.webContents.sendInputEvent({
      type: 'mouseMove',
      x: startX,
      y: startY,
      button: 'left',
      clickCount: 1,
    })
    this.webContents.sendInputEvent({
      type: 'mouseDown',
      x: startX,
      y: startY,
      button: 'left',
      clickCount: 1,
    })

    for (let index = 1; index <= steps; index += 1) {
      const progress = index / steps
      this.webContents.sendInputEvent({
        type: 'mouseMove',
        x: Math.round(startX + (endX - startX) * progress),
        y: Math.round(startY + (endY - startY) * progress),
        button: 'left',
        clickCount: 1,
      })
    }

    this.webContents.sendInputEvent({
      type: 'mouseUp',
      x: endX,
      y: endY,
      button: 'left',
      clickCount: 1,
    })
    return Promise.resolve()
  }

  public setViewport(_options: BrowserViewportOptions): Promise<void> {
    return Promise.resolve()
  }

  public getPageZoomFactor(): number {
    return this.webContents.getZoomFactor()
  }

  public setPageZoomFactor(zoomFactor: number): Promise<void> {
    this.webContents.setZoomFactor(zoomFactor)
    return Promise.resolve()
  }

  public getURL(): string {
    return this.webContents.getURL()
  }

  public getTitle(): string {
    return this.webContents.getTitle()
  }

  public isDestroyed(): boolean {
    return this.webContents.isDestroyed()
  }
}

const createElectronWebContentsBrowserPageDriver: BrowserPageDriverFactory = ({ webContents }) =>
  new ElectronWebContentsBrowserPageDriver(webContents)

export { createElectronWebContentsBrowserPageDriver,ElectronWebContentsBrowserPageDriver }
