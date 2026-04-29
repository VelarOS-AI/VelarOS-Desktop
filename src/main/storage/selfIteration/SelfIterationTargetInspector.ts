import { AppError } from '@shared/error'
import type {
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetChatStatus,
  SelfIterationTargetConsoleEntry,
  SelfIterationTargetDomBounds,
  SelfIterationTargetDomOutlineEntry,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetPageSummary,
  SelfIterationTargetProcessState,
  SelfIterationTargetRuntimeError,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetScreenshot,
} from '@shared/types'

const TARGET_RUNTIME_SNAPSHOT_EXPRESSION = `(() => {
  const trim = (value, maxLength = 140) => {
    if (value == null) return null
    const text = String(value).replace(/\\s+/g, ' ').trim()
    if (!text) return null
    return text.length > maxLength ? text.slice(0, maxLength - 1) + '…' : text
  }

  const readClassName = (element) => {
    const className = element.getAttribute('class')
    if (!className) return null
    return className.split(/\\s+/).filter(Boolean).slice(0, 4).join(' ') || null
  }

  const readLabel = (element) => {
    return (
      trim(element.getAttribute('aria-label')) ||
      trim(element.getAttribute('title')) ||
      trim(element.getAttribute('alt')) ||
      trim(element.textContent)
    )
  }

  const readBounds = (rect) => {
    if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return null
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }

  const isClickable = (element) => {
    const tag = element.tagName.toLowerCase()
    return (
      tag === 'button' ||
      tag === 'a' ||
      tag === 'input' ||
      tag === 'select' ||
      tag === 'textarea' ||
      element.getAttribute('role') === 'button' ||
      element.getAttribute('role') === 'link' ||
      element.hasAttribute('onclick') ||
      element.tabIndex >= 0
    )
  }

  const shouldSkip = (element) => {
    const tag = element.tagName.toLowerCase()
    return tag === 'script' || tag === 'style' || tag === 'template'
  }

  const domOutline = []
  const queue = document.body ? [{ element: document.body, depth: 0 }] : []

  while (queue.length && domOutline.length < 180) {
    const item = queue.shift()
    const element = item.element
    if (shouldSkip(element)) continue

    const style = window.getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    const visible =
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity || '1') > 0 &&
      rect.width > 0 &&
      rect.height > 0

    domOutline.push({
      depth: item.depth,
      tag: element.tagName.toLowerCase(),
      role: element.getAttribute('role'),
      label: readLabel(element),
      id: element.id || null,
      className: readClassName(element),
      clickable: isClickable(element),
      visible,
      bounds: visible ? readBounds(rect) : null,
    })

    const children = Array.from(element.children)
    for (let index = children.length - 1; index >= 0; index -= 1) {
      queue.unshift({ element: children[index], depth: item.depth + 1 })
    }
  }

  let consoleEntries = []
  try {
    const inspector = window.__VELAROS_RUNTIME_INSPECTOR__
    if (inspector && typeof inspector.getConsoleEntries === 'function') {
      consoleEntries = inspector.getConsoleEntries()
    }
  } catch {
    consoleEntries = []
  }

  const normalizedConsole = Array.isArray(consoleEntries)
    ? consoleEntries.slice(-120).map((entry, index) => ({
        id: typeof entry.id === 'string' ? entry.id : 'target-console-' + index,
        level: typeof entry.level === 'string' ? entry.level : 'log',
        message: trim(entry.message, 700) || '(empty)',
        timestamp: typeof entry.timestamp === 'number' ? entry.timestamp : Date.now(),
      }))
    : []

  return {
    title: document.title || null,
    url: window.location.href,
    readyState: document.readyState,
    viewport: {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    },
    domOutline,
    consoleEntries: normalizedConsole,
    runtimeErrors: normalizedConsole
      .filter((entry) => entry.level === 'error' || entry.level === 'exception')
      .map((entry) => ({
        message: entry.message,
        timestamp: entry.timestamp,
      })),
  }
})()`

function buildTargetChatExpression(request: {
  message: string
  waitForCompletion: boolean
  timeoutMs: number
}): string {
  return `(async () => {
    const bridge = window.__VELAROS_SELF_ITERATION_TARGET_BRIDGE__
    if (!bridge || bridge.version !== 1 || typeof bridge.sendMessage !== 'function') {
      throw new Error('Self-iteration target chat bridge is unavailable.')
    }
    return await bridge.sendMessage(${JSON.stringify(request)})
  })()`
}

interface CdpPageInfo {
  id?: unknown
  type?: unknown
  title?: unknown
  url?: unknown
  webSocketDebuggerUrl?: unknown
}

interface CdpEvaluateResult {
  result?: {
    value?: unknown
    description?: string
  }
  exceptionDetails?: {
    text?: string
    exception?: {
      description?: string
      value?: unknown
    }
  }
}

interface CdpScreenshotResult {
  data?: string
}

interface PendingCdpRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

class CdpConnection {
  private nextId = 1
  private readonly pending = new Map<number, PendingCdpRequest>()

  private constructor(private readonly socket: WebSocket) {
    this.socket.onmessage = (event: { data: unknown }) => {
      this.handleMessage(event.data)
    }
    this.socket.onclose = () => {
      this.rejectPending(new AppError('NETWORK', 'Runtime target debugger connection closed.'))
    }
  }

  static open(url: string, timeoutMs = 2_500): Promise<CdpConnection> {
    const WebSocketCtor = globalThis.WebSocket
    if (!WebSocketCtor) {
      return Promise.reject(
        new AppError('PLATFORM', 'This runtime does not provide a WebSocket implementation.')
      )
    }

    return new Promise((resolve, reject) => {
      const socket = new WebSocketCtor(url)
      const timeout = setTimeout(() => {
        socket.close()
        reject(new AppError('TIMEOUT', 'Timed out connecting to runtime target debugger.'))
      }, timeoutMs)

      socket.onopen = () => {
        clearTimeout(timeout)
        resolve(new CdpConnection(socket))
      }
      socket.onerror = () => {
        clearTimeout(timeout)
        reject(new AppError('NETWORK', 'Failed to connect to runtime target debugger.'))
      }
    })
  }

  send<T>(method: string, params?: Record<string, unknown>, timeoutMs = 5_000): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new AppError('NETWORK', 'Runtime target debugger connection is not open.')
      )
    }

    const id = this.nextId
    this.nextId += 1

    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        reject(new AppError('TIMEOUT', `Runtime target debugger command timed out: ${method}`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      })

      this.socket.send(JSON.stringify({ id, method, params: params ?? {} }))
    })
  }

  close(): void {
    this.rejectPending(new AppError('NETWORK', 'Runtime target debugger connection closed.'))
    try {
      this.socket.close()
    } catch {
      // Ignore close failures while tearing down an inspection connection.
    }
  }

  private handleMessage(data: unknown): void {
    const text = this.readMessageData(data)
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      return
    }

    if (!this.isRecord(message) || typeof message.id !== 'number') {
      return
    }

    const pending = this.pending.get(message.id)
    if (!pending) {
      return
    }

    clearTimeout(pending.timeout)
    this.pending.delete(message.id)

    const error = this.isRecord(message.error) ? message.error : null
    if (error) {
      pending.reject(
        new AppError(
          'NETWORK',
          typeof error.message === 'string'
            ? error.message
            : 'Runtime target debugger command failed.',
          undefined,
          { code: error.code }
        )
      )
      return
    }

    pending.resolve(message.result ?? {})
  }

  private readMessageData(data: unknown): string {
    if (typeof data === 'string') {
      return data
    }
    if (data instanceof ArrayBuffer) {
      return Buffer.from(data).toString('utf8')
    }
    if (ArrayBuffer.isView(data)) {
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
    }

    return String(data)
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
  }
}

class SelfIterationTargetInspector {
  async inspect(
    target: SelfIterationTargetProcessState,
    request: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    const generatedAt = Date.now()
    const debugPort = target.remoteDebuggingPort
    const fallback = this.createEmptySnapshot(generatedAt, target, debugPort)

    if (target.status !== 'running' && target.status !== 'starting') {
      return {
        ...fallback,
        error: 'Runtime target is not running.',
      }
    }

    if (!debugPort) {
      return {
        ...fallback,
        error: 'Runtime target remote debugging port is unavailable.',
      }
    }

    let pages: SelfIterationTargetPageSummary[] = []
    try {
      pages = await this.listPagesWithRetry(debugPort)
    } catch (error) {
      return {
        ...fallback,
        error: AppError.from(error).message,
      }
    }

    const page = this.selectPage(pages, request.pageId)
    if (!page?.webSocketDebuggerUrl) {
      return {
        ...fallback,
        pages,
        error: pages.length
          ? 'No inspectable page was found in the runtime target.'
          : 'Runtime target debugger returned no pages yet.',
      }
    }

    let connection: CdpConnection | null = null
    try {
      connection = await CdpConnection.open(page.webSocketDebuggerUrl)
      await connection.send('Page.enable').catch(() => null)
      await connection.send('Runtime.enable').catch(() => null)
      await connection.send('Page.bringToFront').catch(() => null)

      const runtimeSnapshot = await this.captureRuntimeSnapshot(connection, request)
      const screenshot =
        request.includeScreenshot === false
          ? null
          : await this.captureScreenshot(connection, runtimeSnapshot.viewport)

      return {
        generatedAt,
        target,
        debugPort,
        pages,
        selectedPageId: page.id,
        title: runtimeSnapshot.title ?? page.title,
        url: runtimeSnapshot.url ?? page.url,
        readyState: runtimeSnapshot.readyState,
        viewport: runtimeSnapshot.viewport,
        screenshot,
        domOutline: request.includeDom === false ? [] : runtimeSnapshot.domOutline,
        consoleEntries:
          request.includeConsole === false ? [] : runtimeSnapshot.consoleEntries.slice(-120),
        runtimeErrors:
          request.includeConsole === false ? [] : runtimeSnapshot.runtimeErrors.slice(-40),
        error: null,
      }
    } catch (error) {
      return {
        ...fallback,
        pages,
        selectedPageId: page.id,
        title: page.title,
        url: page.url,
        error: AppError.from(error).message,
      }
    } finally {
      connection?.close()
    }
  }

  async chat(
    target: SelfIterationTargetProcessState,
    request: SelfIterationTargetChatRequest
  ): Promise<SelfIterationTargetChatResult> {
    const generatedAt = Date.now()
    const debugPort = target.remoteDebuggingPort
    const fallback = this.createEmptyChatResult(generatedAt, target, debugPort)
    const message = request.message.trim()

    if (!message) {
      return {
        ...fallback,
        error: 'Target chat message is required.',
      }
    }

    if (target.status !== 'running' && target.status !== 'starting') {
      return {
        ...fallback,
        error: 'Runtime target is not running.',
      }
    }

    if (!debugPort) {
      return {
        ...fallback,
        error: 'Runtime target remote debugging port is unavailable.',
      }
    }

    let pages: SelfIterationTargetPageSummary[] = []
    try {
      pages = await this.listPagesWithRetry(debugPort)
    } catch (error) {
      return {
        ...fallback,
        error: AppError.from(error).message,
      }
    }

    const page = this.selectPage(pages, request.pageId)
    if (!page?.webSocketDebuggerUrl) {
      return {
        ...fallback,
        error: pages.length
          ? 'No chat-capable page was found in the runtime target.'
          : 'Runtime target debugger returned no pages yet.',
      }
    }

    let connection: CdpConnection | null = null
    try {
      connection = await CdpConnection.open(page.webSocketDebuggerUrl)
      await connection.send('Runtime.enable').catch(() => null)
      await connection.send('Page.bringToFront').catch(() => null)
      const payload = await this.evaluateTargetChatBridge(connection, {
        message,
        waitForCompletion: request.waitForCompletion !== false,
        timeoutMs: this.normalizeTargetChatTimeout(request.timeoutMs),
      })

      return {
        generatedAt,
        target,
        debugPort,
        pageId: page.id,
        sent: this.readBoolean(payload.sent),
        status: this.readTargetChatStatus(payload.status),
        error: this.readString(payload.error),
      }
    } catch (error) {
      return {
        ...fallback,
        pageId: page.id,
        error: AppError.from(error).message,
      }
    } finally {
      connection?.close()
    }
  }

  private async listPagesWithRetry(port: number): Promise<SelfIterationTargetPageSummary[]> {
    let lastError: unknown = null
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const pages = await this.listPages(port)
        if (pages.length || attempt === 5) {
          return pages
        }
      } catch (error) {
        lastError = error
      }

      await this.delay(300)
    }

    throw AppError.from(lastError ?? new Error('Runtime target debugger returned no pages.'))
  }

  private async listPages(port: number): Promise<SelfIterationTargetPageSummary[]> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 1_200)

    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new AppError(
          'NETWORK',
          `Runtime target debugger returned HTTP ${response.status}.`
        )
      }

      const json = (await response.json()) as unknown
      if (!Array.isArray(json)) {
        return []
      }

      return json.map((page) => this.normalizePage(page)).filter((page) => page.id)
    } finally {
      clearTimeout(timeout)
    }
  }

  private normalizePage(page: unknown): SelfIterationTargetPageSummary {
    const record = this.isRecord(page) ? (page as CdpPageInfo) : {}

    return {
      id: typeof record.id === 'string' ? record.id : '',
      type: typeof record.type === 'string' ? record.type : 'unknown',
      title: typeof record.title === 'string' ? record.title : '',
      url: typeof record.url === 'string' ? record.url : '',
      webSocketDebuggerUrl:
        typeof record.webSocketDebuggerUrl === 'string' ? record.webSocketDebuggerUrl : null,
    }
  }

  private selectPage(
    pages: SelfIterationTargetPageSummary[],
    pageId?: string
  ): SelfIterationTargetPageSummary | null {
    const requested = pageId ? pages.find((page) => page.id === pageId) : null
    if (requested) {
      return requested
    }

    return (
      pages.find(
        (page) =>
          page.type === 'page' &&
          Boolean(page.webSocketDebuggerUrl) &&
          !page.url.startsWith('devtools://')
      ) ??
      pages.find((page) => Boolean(page.webSocketDebuggerUrl)) ??
      null
    )
  }

  private async captureRuntimeSnapshot(
    connection: CdpConnection,
    request: SelfIterationTargetInspectRequest
  ): Promise<{
    title: string | null
    url: string | null
    readyState: string | null
    viewport: SelfIterationTargetDomBounds | null
    domOutline: SelfIterationTargetDomOutlineEntry[]
    consoleEntries: SelfIterationTargetConsoleEntry[]
    runtimeErrors: SelfIterationTargetRuntimeError[]
  }> {
    const evaluation = await connection.send<CdpEvaluateResult>('Runtime.evaluate', {
      expression: TARGET_RUNTIME_SNAPSHOT_EXPRESSION,
      returnByValue: true,
      awaitPromise: true,
      timeout: 5_000,
    })

    if (evaluation.exceptionDetails) {
      throw new AppError(
        'NETWORK',
        evaluation.exceptionDetails.exception?.description ??
          evaluation.exceptionDetails.text ??
          'Runtime target snapshot evaluation failed.'
      )
    }

    const payload = this.isRecord(evaluation.result?.value) ? evaluation.result?.value : {}

    return {
      title: this.readString(payload.title),
      url: this.readString(payload.url),
      readyState: this.readString(payload.readyState),
      viewport: this.readBounds(payload.viewport),
      domOutline: request.includeDom === false ? [] : this.readDomOutline(payload.domOutline),
      consoleEntries:
        request.includeConsole === false ? [] : this.readConsoleEntries(payload.consoleEntries),
      runtimeErrors:
        request.includeConsole === false ? [] : this.readRuntimeErrors(payload.runtimeErrors),
    }
  }

  private async evaluateTargetChatBridge(
    connection: CdpConnection,
    request: {
      message: string
      waitForCompletion: boolean
      timeoutMs: number
    }
  ): Promise<Record<string, unknown>> {
    const evaluation = await connection.send<CdpEvaluateResult>(
      'Runtime.evaluate',
      {
        expression: buildTargetChatExpression(request),
        returnByValue: true,
        awaitPromise: true,
        timeout: request.timeoutMs + 2_000,
      },
      request.timeoutMs + 4_000
    )

    if (evaluation.exceptionDetails) {
      throw new AppError(
        'NETWORK',
        evaluation.exceptionDetails.exception?.description ??
          evaluation.exceptionDetails.text ??
          'Runtime target chat bridge evaluation failed.'
      )
    }

    return this.isRecord(evaluation.result?.value) ? evaluation.result.value : {}
  }

  private async captureScreenshot(
    connection: CdpConnection,
    viewport: SelfIterationTargetDomBounds | null
  ): Promise<SelfIterationTargetScreenshot | null> {
    const result = await connection.send<CdpScreenshotResult>('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    })

    if (!result.data) {
      return null
    }

    return {
      dataUrl: `data:image/png;base64,${result.data}`,
      width: viewport?.width ?? 0,
      height: viewport?.height ?? 0,
      capturedAt: Date.now(),
    }
  }

  private readDomOutline(value: unknown): SelfIterationTargetDomOutlineEntry[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value.slice(0, 180).map((entry) => {
      const record = this.isRecord(entry) ? entry : {}
      return {
        depth: this.readNumber(record.depth) ?? 0,
        tag: this.readString(record.tag) ?? 'unknown',
        role: this.readString(record.role),
        label: this.readString(record.label),
        id: this.readString(record.id),
        className: this.readString(record.className),
        clickable: record.clickable === true,
        visible: record.visible !== false,
        bounds: this.readBounds(record.bounds),
      }
    })
  }

  private readConsoleEntries(value: unknown): SelfIterationTargetConsoleEntry[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value.slice(-120).map((entry, index) => {
      const record = this.isRecord(entry) ? entry : {}
      const level = this.readString(record.level)

      return {
        id: this.readString(record.id) ?? `target-console-${index}`,
        level: this.isConsoleLevel(level) ? level : 'log',
        message: this.readString(record.message) ?? '(empty)',
        timestamp: this.readNumber(record.timestamp) ?? Date.now(),
      }
    })
  }

  private readRuntimeErrors(value: unknown): SelfIterationTargetRuntimeError[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value.slice(-40).map((entry) => {
      const record = this.isRecord(entry) ? entry : {}
      return {
        message: this.readString(record.message) ?? '(unknown runtime error)',
        timestamp: this.readNumber(record.timestamp) ?? Date.now(),
      }
    })
  }

  private readBounds(value: unknown): SelfIterationTargetDomBounds | null {
    if (!this.isRecord(value)) {
      return null
    }

    const width = this.readNumber(value.width)
    const height = this.readNumber(value.height)
    if (width === null || height === null) {
      return null
    }

    return {
      x: this.readNumber(value.x) ?? 0,
      y: this.readNumber(value.y) ?? 0,
      width,
      height,
    }
  }

  private readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value : null
  }

  private readBoolean(value: unknown): boolean {
    return value === true
  }

  private readNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  private readTargetChatStatus(value: unknown): SelfIterationTargetChatStatus | null {
    if (!this.isRecord(value)) {
      return null
    }

    return {
      available: value.available === true,
      version: this.readNumber(value.version),
      sessionId: this.readString(value.sessionId),
      sessionKind: this.readString(value.sessionKind),
      runtimeStatus: this.readString(value.runtimeStatus) ?? 'unknown',
      isStreaming: value.isStreaming === true,
      messageCount: this.readNumber(value.messageCount) ?? 0,
      lastUserText: this.readString(value.lastUserText),
      lastAssistantText: this.readString(value.lastAssistantText),
      lastTraceSummary: this.readString(value.lastTraceSummary),
      updatedAt: this.readNumber(value.updatedAt) ?? Date.now(),
    }
  }

  private normalizeTargetChatTimeout(value: unknown): number {
    const parsed = this.readNumber(value)
    if (parsed === null) {
      return 90_000
    }

    return Math.min(180_000, Math.max(10_000, Math.round(parsed)))
  }

  private isConsoleLevel(value: string | null): value is SelfIterationTargetConsoleEntry['level'] {
    return (
      value === 'debug' ||
      value === 'info' ||
      value === 'log' ||
      value === 'warn' ||
      value === 'error' ||
      value === 'exception'
    )
  }

  private createEmptySnapshot(
    generatedAt: number,
    target: SelfIterationTargetProcessState,
    debugPort: number | null
  ): SelfIterationTargetRuntimeSnapshot {
    return {
      generatedAt,
      target,
      debugPort,
      pages: [],
      selectedPageId: null,
      title: null,
      url: null,
      readyState: null,
      viewport: null,
      screenshot: null,
      domOutline: [],
      consoleEntries: [],
      runtimeErrors: [],
      error: null,
    }
  }

  private createEmptyChatResult(
    generatedAt: number,
    target: SelfIterationTargetProcessState,
    debugPort: number | null
  ): SelfIterationTargetChatResult {
    return {
      generatedAt,
      target,
      debugPort,
      pageId: null,
      sent: false,
      status: null,
      error: null,
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, ms)
    })
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
  }
}

export { SelfIterationTargetInspector }
