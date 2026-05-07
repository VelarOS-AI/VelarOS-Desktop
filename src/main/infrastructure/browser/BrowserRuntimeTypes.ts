import type electron from 'electron'
import type { BrowserNavigationHistoryRestore, BrowserPageDiagnosticEntry } from '@shared/types'

export const DEFAULT_BROWSER_VIEWPORT = {
  width: 1365,
  height: 768,
} as const

export interface BrowserSession {
  webContents: electron.WebContents
  visible: boolean
  url: string | null
  diagnostics: BrowserPageDiagnosticEntry[]
  /** B2: 最近一次导航历史 */
  lastNavigation: {
    url: string
    type: 'load' | 'redirect' | 'back-forward' | 'unknown'
    errorCode?: number
    errorDescription?: string
    failedAt?: number
  } | null
  /** B3: 最近一次导航错误（HTTP 4xx/5xx 或 did-fail-load）*/
  lastNavigationError: {
    url: string
    errorCode: number
    errorDescription: string
    failedAt: number
  } | null
}

export interface ElectronBrowserRuntimeOptions {
  onSessionSiteChange?: (
    sessionId: string,
    url: string,
    navigationHistory?: BrowserNavigationHistoryRestore | null
  ) => void
  onSessionPageReady?: (sessionId: string, url: string) => void
  onSessionClosed?: (sessionId: string) => void
}
