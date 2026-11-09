import type { BrowserPagePreviewStreamEvent } from '@velaros-ai/capabilities/browser'

export interface BrowserPreviewAvailability {
  available: boolean
  reason: 'ok' | 'no-frame-port'
  message: string
}

export interface BrowserPreviewClient {
  id: number
  isDestroyed(): boolean
  /** 当前 renderer 文档替换、崩溃或销毁时断开；窗口对象可能仍然存活。 */
  onDisconnected(listener: () => void): () => void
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
