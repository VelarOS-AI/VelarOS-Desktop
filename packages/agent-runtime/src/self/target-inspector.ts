import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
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
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

const log = logRuntime.tag('SelfIterationTargetInspector')

/**
 * 在目标页面内执行的快照脚本。
 *
 * 读取标题、URL、视口、DOM 大纲、console 缓存和运行时错误；
 * 脚本必须自包含，因为它会通过 Chrome DevTools Protocol 注入到目标页面。
 */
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

/** 构建调用目标页面 chat bridge 的表达式。 */
function buildTargetChatExpression(request: {
  message: string
  waitForCompletion: boolean
  timeoutMs: number
  workspaceRoot: Nullable<string>
}): string {
  return `(async () => {
    const bridge = window.__VELAROS_SELF_ITERATION_TARGET_BRIDGE__
    if (!bridge || bridge.version !== 1 || typeof bridge.sendMessage !== 'function') {
      throw new Error('Self-iteration target chat bridge is unavailable.')
    }
    return await bridge.sendMessage(${JSON.stringify(request)})
  })()`
}

/** /json/list 返回的 CDP 页面信息。 */
interface CdpPageInfo {
  id?: unknown
  type?: unknown
  title?: unknown
  url?: unknown
  webSocketDebuggerUrl?: unknown
}

/** Runtime.evaluate 的精简返回结构。 */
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

/** Page.captureScreenshot 的精简返回结构。 */
interface CdpScreenshotResult {
  data?: string
}

/** 等待中的 CDP 请求。 */
interface PendingCdpRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timeout: TimerLease
}

/**
 * Chrome DevTools Protocol WebSocket 连接。
 *
 * 提供 request/response id 关联、超时处理和连接关闭时的 pending 请求清理。
 */
class CdpConnection {
  /** 下一个 CDP 请求 id。 */
  private nextId = 1
  /** 尚未返回的 CDP 请求。 */
  private readonly pending = new Map<number, PendingCdpRequest>()
  /** CDP 连接级 timer 作用域，连接关闭时统一取消 pending 命令。 */
  private readonly timers = new TimerScope({ name: 'CdpConnection' })

  private constructor(private readonly socket: WebSocket) {
    this.socket.onmessage = (event: { data: unknown }) => {
      this.handleMessage(event.data)
    }
    this.socket.onclose = () => {
      this.rejectPending(new AppError('NETWORK', 'Runtime target debugger connection closed.'))
    }
  }

  /** 打开 CDP WebSocket 连接。 */
  public static open(url: string, timeoutMs = 2_500): Promise<CdpConnection> {
    const WebSocketCtor = globalThis.WebSocket
    if (!WebSocketCtor) {
      return Promise.reject(
        new AppError('PLATFORM', 'This runtime does not provide a WebSocket implementation.')
      )
    }

    const timers = new TimerScope({ name: 'CdpConnection.open' })
    return new Promise((resolve, reject) => {
      const socket = new WebSocketCtor(url)
      const timeout = timers.after(timeoutMs, () => {
        socket.close()
        timers.dispose()
        reject(new AppError('TIMEOUT', 'Timed out connecting to runtime target debugger.'))
      })

      socket.onopen = () => {
        timeout.cancel()
        timers.dispose()
        resolve(new CdpConnection(socket))
      }
      socket.onerror = () => {
        timeout.cancel()
        timers.dispose()
        reject(new AppError('NETWORK', 'Failed to connect to runtime target debugger.'))
      }
    })
  }

  /** 发送 CDP 命令并等待对应 id 的响应。 */
  public send<T>(method: string, params?: Record<string, unknown>, timeoutMs = 5_000): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new AppError('NETWORK', 'Runtime target debugger connection is not open.')
      )
    }

    const id = this.nextId
    this.nextId += 1

    return new Promise<T>((resolve, reject) => {
      const timeout = this.timers.after(timeoutMs, () => {
        this.pending.delete(id)
        reject(new AppError('TIMEOUT', `Runtime target debugger command timed out: ${method}`))
      })

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      })

      // CDP 消息必须是 JSON 文本，response 会通过 handleMessage 按 id 匹配回来。
      this.socket.send(JSON.stringify({ id, method, params: params ?? {} }))
    })
  }

  /** 关闭连接并拒绝所有等待中的请求。 */
  public close(): void {
    this.rejectPending(new AppError('NETWORK', 'Runtime target debugger connection closed.'))
    this.timers.dispose()
    try {
      this.socket.close()
    } catch (error) {
      log.debug('关闭运行目标调试连接失败', { error })
      // Ignore close failures while tearing down an inspection connection.
    }
  }

  /** 处理 CDP 返回消息。 */
  private handleMessage(data: unknown): void {
    const text = this.readMessageData(data)
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch (error) {
      log.debug('解析运行目标调试消息失败', { error })
      return
    }

    if (!this.isRecord(message) || typeof message.id !== 'number') {
      return
    }

    const pending = this.pending.get(message.id)
    if (!pending) {
      return
    }

    pending.timeout.cancel()
    this.pending.delete(message.id)

    const error = this.isRecord(message.error) ? message.error : null
    if (error) {
      // CDP error 也包装成 AppError，方便上层统一展示。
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

  /** 把 WebSocket data 转成字符串。 */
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

  /** 拒绝全部等待中的请求。 */
  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.timeout.cancel()
      pending.reject(error)
    }
    this.pending.clear()
  }

  /** 判断未知值是否为普通对象。 */
  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value != null
  }
}

/**
 * 自迭代运行目标检查器。
 *
 * 通过目标进程的 remote debugging port 连接 CDP，采集页面状态、截图、DOM 和 console，
 * 也可以通过目标页面暴露的 bridge 发送聊天消息。
 */
class TargetInspector {
  /** 采集运行目标页面快照。 */
  public async inspect(
    target: SelfIterationTargetProcessState,
    request: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    const generatedAt = Date.now()
    const debugPort = target.remoteDebuggingPort
    // 所有早退和异常路径都基于 fallback，保证返回结构稳定。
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
      // 目标页面启动早期 /json/list 可能暂时为空，所以带重试。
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

    let connection: Nullable<CdpConnection> = null
    try {
      connection = await CdpConnection.open(page.webSocketDebuggerUrl)
      // enable/bringToFront 失败不阻塞快照，只要 Runtime.evaluate 可用即可。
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
      // 保留页面列表和选中页信息，方便 UI 展示失败上下文。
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

  /** 通过目标页面 bridge 发送聊天消息。 */
  public async chat(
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

    let connection: Nullable<CdpConnection> = null
    try {
      connection = await CdpConnection.open(page.webSocketDebuggerUrl)
      await connection.send('Runtime.enable').catch(() => null)
      await connection.send('Page.bringToFront').catch(() => null)
      const payload = await this.evaluateTargetChatBridge(connection, {
        message,
        waitForCompletion: request.waitForCompletion !== false,
        timeoutMs: this.normalizeTargetChatTimeout(request.timeoutMs),
        workspaceRoot: (<T,>(value: T) => (isPresent(value) ? value : null))(target.workspace?.targetRoot ?? target.cwd),
      })

      // bridge 返回值来自页面环境，所有字段都做宽松读取。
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

  /** 重试读取 CDP 页面列表。 */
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
        log.debug('重试时列出运行目标页面失败', {
          port,
          attempt,
          error,
        })
      }

      await this.delay(300)
    }

    throw AppError.from(lastError ?? new Error('Runtime target debugger returned no pages.'))
  }

  /** 从 remote debugging HTTP 端点读取页面列表。 */
  private async listPages(port: number): Promise<SelfIterationTargetPageSummary[]> {
    const timers = new TimerScope({ name: 'TargetInspector.listPages' })

    try {
      const response = await timers.withTimeout(
        1_200,
        (signal) =>
          fetch(`http://127.0.0.1:${port}/json/list`, {
            signal,
          }),
        { timeoutMessage: 'Runtime target debugger 页面列表读取超时。' }
      )
      if (!response.ok) {
        throw new AppError('NETWORK', `Runtime target debugger returned HTTP ${response.status}.`)
      }

      const json = (await response.json()) as unknown
      if (!Array.isArray(json)) {
        return []
      }

      return json.map((page) => this.normalizePage(page)).filter((page) => page.id)
    } finally {
      timers.dispose()
    }
  }

  /** 标准化 CDP 页面信息。 */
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

  /** 选择要检查的页面，优先使用请求指定 pageId，其次选择普通 page。 */
  private selectPage(
    pages: SelfIterationTargetPageSummary[],
    pageId?: string
  ): Nullable<SelfIterationTargetPageSummary> {
    const requested = pageId ? pages.find((page) => page.id === pageId) : null
    if (requested) {
      return requested
    }

    return (
      (<T,>(value: T) => (isPresent(value) ? value : null))(pages.find(
        (page) =>
          page.type === 'page' &&
          Boolean(page.webSocketDebuggerUrl) &&
          !page.url.startsWith('devtools://')
      ) ??
      pages.find((page) => Boolean(page.webSocketDebuggerUrl)))
    )
  }

  /** 在目标页面执行快照脚本并解析结果。 */
  private async captureRuntimeSnapshot(
    connection: CdpConnection,
    request: SelfIterationTargetInspectRequest
  ): Promise<{
    title: Nullable<string>
    url: Nullable<string>
    readyState: Nullable<string>
    viewport: Nullable<SelfIterationTargetDomBounds>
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

    // 页面脚本返回未知结构，下面全部用 read* 做容错解析。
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

  /** 调用目标页面 self-iteration chat bridge。 */
  private async evaluateTargetChatBridge(
    connection: CdpConnection,
    request: {
      message: string
      waitForCompletion: boolean
      timeoutMs: number
      workspaceRoot: Nullable<string>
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

  /** 截取当前页面截图。 */
  private async captureScreenshot(
    connection: CdpConnection,
    viewport: Nullable<SelfIterationTargetDomBounds>
  ): Promise<Nullable<SelfIterationTargetScreenshot>> {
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

  /** 解析 DOM 大纲。 */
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

  /** 解析 console entries。 */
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

  /** 解析 runtime error 列表。 */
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

  /** 解析 DOM bounds。 */
  private readBounds(value: unknown): Nullable<SelfIterationTargetDomBounds> {
    if (!this.isRecord(value)) {
      return null
    }

    const width = this.readNumber(value.width)
    const height = this.readNumber(value.height)
    if (width == null || height == null) {
      return null
    }

    return {
      x: this.readNumber(value.x) ?? 0,
      y: this.readNumber(value.y) ?? 0,
      width,
      height,
    }
  }

  /** 读取非空字符串。 */
  private readString(value: unknown): Nullable<string> {
    return typeof value === 'string' && value.trim() ? value : null
  }

  /** 读取布尔值。 */
  private readBoolean(value: unknown): boolean {
    return value === true
  }

  /** 读取有限数字。 */
  private readNumber(value: unknown): Nullable<number> {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  /** 解析目标 chat bridge 状态。 */
  private readTargetChatStatus(value: unknown): Nullable<SelfIterationTargetChatStatus> {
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

  /** 规范化目标 chat 等待超时。 */
  private normalizeTargetChatTimeout(value: unknown): number {
    const parsed = this.readNumber(value)
    if (parsed == null) {
      return 90_000
    }

    return Math.min(180_000, Math.max(10_000, Math.round(parsed)))
  }

  /** 判断 console level 是否属于共享类型允许值。 */
  private isConsoleLevel(value: Nullable<string>): value is SelfIterationTargetConsoleEntry['level'] {
    return (
      value === 'debug' ||
      value === 'info' ||
      value === 'log' ||
      value === 'warn' ||
      value === 'error' ||
      value === 'exception'
    )
  }

  /** 构造空快照，用于错误路径保持返回结构完整。 */
  private createEmptySnapshot(
    generatedAt: number,
    target: SelfIterationTargetProcessState,
    debugPort: Nullable<number>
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

  /** 构造空 chat 结果。 */
  private createEmptyChatResult(
    generatedAt: number,
    target: SelfIterationTargetProcessState,
    debugPort: Nullable<number>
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

  /** 简单延迟工具，用于 CDP 页面列表重试。 */
  private delay(ms: number): Promise<void> {
    return TimerScope.sleep(ms, { label: 'TargetInspector.retryDelay' })
  }

  /** 判断未知值是否为普通对象。 */
  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value != null
  }
}

export { TargetInspector }
export { TargetInspector as SelfIterationTargetInspector }
