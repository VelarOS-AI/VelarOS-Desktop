import type { BrowserPagePreviewStreamEvent } from '@velaros-ai/velaros/browser'

export interface BrowserPreviewAvailability {
  available: boolean
  reason: 'ok' | 'no-frame-port' | 'not-external-mode'
  message: string
}

export interface BrowserPreviewClient {
  id: number
  isDestroyed(): boolean
  onDestroyed(listener: () => void): () => void
  send(event: BrowserPagePreviewStreamEvent): void
}

export interface BrowserPreviewStream {
  client: BrowserPreviewClient
  sessionId: string
  controller: AbortController
  ready: Promise<void>
  detach: () => void
  started: boolean
  stopped?: Promise<void>
}
