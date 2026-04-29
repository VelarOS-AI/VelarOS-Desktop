import type electron from 'electron'
import type { BrowserPageDiagnosticEntry } from '@shared/types'

export const DEFAULT_BROWSER_VIEWPORT = {
  width: 1365,
  height: 768,
} as const

export interface BrowserSession {
  window: electron.BrowserWindow
  url: string | null
  diagnostics: BrowserPageDiagnosticEntry[]
}

export interface ElectronBrowserRuntimeOptions {
  onSessionSiteChange?: (sessionId: string, url: string) => void
  onSessionPageReady?: (sessionId: string, url: string) => void
  onSessionClosed?: (sessionId: string) => void
}
