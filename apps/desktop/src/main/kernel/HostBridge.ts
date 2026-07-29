import { createServer, type Server, type Socket } from 'node:net'

import { AppError } from '@velaros-ai/core/error'

import {
  defaultHostBridgeSocketPath,
  prepareHostBridgeSocketPath,
  removeHostBridgeSocketPath,
  restrictHostBridgeSocketPath,
} from '../storage/kernel/HostBridgeSocketFile'

export interface HostBridgeInvokeContext {
  readonly signal: AbortSignal
  publish(type: string, payload: unknown): Promise<void>
}

export interface HostBridgeCapabilityHandler {
  getOperationMetadata(
    operation: string,
  ):
    | { readonly permissions: readonly string[]; readonly reason?: string }
    | undefined
  invoke(
    operation: string,
    scope: unknown,
    input: unknown,
    context: HostBridgeInvokeContext,
  ): unknown | Promise<unknown>
}

export interface DesktopHostBridgeServerOptions {
  readonly socketPath?: string
}

export function defaultDesktopHostBridgeSocketPath(): string {
  return defaultHostBridgeSocketPath()
}

/**
 * Product-side HostBridge: exposes local capability handlers to the Kernel
 * sidecar isolation adapter over a loopback Unix socket.
 */
export class DesktopHostBridgeServer {
  private readonly handlers = new Map<string, HostBridgeCapabilityHandler>()
  private readonly socketPath: string
  private readonly server: Server
  private readonly sockets = new Set<Socket>()
  private readonly inflight = new Map<string, AbortController>()
  private disposePromise?: Promise<void>
  private started = false

  public constructor(options: DesktopHostBridgeServerOptions = {}) {
    this.socketPath = options.socketPath ?? defaultDesktopHostBridgeSocketPath()
    this.server = createServer((socket) => this.accept(socket))
  }

  public getEndpointPath(): string {
    return this.socketPath
  }

  public register(
    capabilityId: string,
    handler: HostBridgeCapabilityHandler,
  ): void {
    this.handlers.set(capabilityId, handler)
  }

  public async start(): Promise<string> {
    if (this.started) return this.socketPath
    await prepareHostBridgeSocketPath(this.socketPath)
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.socketPath, () => {
        this.server.off('error', reject)
        resolve()
      })
    })
    await restrictHostBridgeSocketPath(this.socketPath)
    this.started = true
    return this.socketPath
  }

  /** 挂断全链：在途调用中止 → 连接销毁 → 监听关闭 → socket 文件清理 → handler 解绑。幂等。 */
  public async dispose(): Promise<void> {
    this.disposePromise ??= this.disposeOnce()
    return this.disposePromise
  }

  private async disposeOnce(): Promise<void> {
    for (const controller of this.inflight.values()) controller.abort()
    this.inflight.clear()
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    if (this.started) {
      await new Promise<void>((resolve) => {
        this.server.close(() => resolve())
      })
      await removeHostBridgeSocketPath(this.socketPath)
    }
    this.handlers.clear()
    this.started = false
  }

  private accept(socket: Socket): void {
    socket.setEncoding('utf8')
    this.sockets.add(socket)
    let buffer = ''
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim().length > 0) void this.handleLine(socket, line)
        index = buffer.indexOf('\n')
      }
    })
    socket.on('error', () => undefined)
    socket.on('close', () => this.sockets.delete(socket))
  }

  private async handleLine(socket: Socket, line: string): Promise<void> {
    let requestId = 'invalid'
    try {
      const raw = JSON.parse(line) as Record<string, unknown>
      requestId = typeof raw.requestId === 'string' ? raw.requestId : 'invalid'
      if (raw.type === 'cancel') {
        this.inflight.get(requestId)?.abort()
        return
      }
      if (raw.type !== 'request' || typeof raw.method !== 'string') {
        throw new AppError('INVALID_FRAME', 'Invalid HostBridge frame')
      }
      const result = await this.dispatch(socket, requestId, raw.method, raw.params)
      this.send(socket, {
        type: 'response',
        requestId,
        status: 'ok',
        result,
      })
    } catch (error) {
      if (isAbortError(error)) {
        this.send(socket, {
          type: 'response',
          requestId,
          status: 'error',
          error: {
            code: 'CALL_ABORTED',
            message: 'HostBridge invoke aborted',
            retryable: false,
          },
        })
        return
      }
      this.send(socket, {
        type: 'response',
        requestId,
        status: 'error',
        error: {
          code: readErrorCode(error),
          message: error instanceof Error ? error.message : String(error),
          retryable: false,
        },
      })
    }
  }

  private async dispatch(
    socket: Socket,
    requestId: string,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    switch (method) {
      case 'ping':
        return { ok: true }
      case 'capability.metadata': {
        const { capabilityId, operation } = readCapabilityOp(params)
        const handler = this.handlers.get(capabilityId)
        if (handler === undefined) return null
        return handler.getOperationMetadata(operation) ?? null
      }
      case 'capability.invoke': {
        const { capabilityId, operation, scope, input } = readInvoke(params)
        const handler = this.handlers.get(capabilityId)
        if (handler === undefined) {
          throw new AppError(
            'CAPABILITY_NOT_BOUND',
            `HostBridge has no handler for "${capabilityId}"`
          )
        }
        const controller = new AbortController()
        this.inflight.set(requestId, controller)
        try {
          return await handler.invoke(operation, scope, input, {
            signal: controller.signal,
            publish: async (type, payload) => {
              this.send(socket, {
                type: 'event',
                requestId,
                eventType: type,
                payload,
              })
            },
          })
        } finally {
          this.inflight.delete(requestId)
        }
      }
      default:
        throw new AppError('METHOD_NOT_FOUND', `Unknown HostBridge method "${method}"`)
    }
  }

  private send(socket: Socket, frame: unknown): void {
    if (socket.destroyed) return
    socket.write(`${JSON.stringify(frame)}\n`)
  }
}

function readCapabilityOp(params: unknown): {
  capabilityId: string
  operation: string
} {
  if (typeof params !== 'object' || params === null) {
    throw new AppError('INVALID_PARAMS', 'Invalid metadata params')
  }
  const capabilityId = Reflect.get(params, 'capabilityId')
  const operation = Reflect.get(params, 'operation')
  if (typeof capabilityId !== 'string' || typeof operation !== 'string') {
    throw new AppError('INVALID_PARAMS', 'Invalid metadata params')
  }
  return { capabilityId, operation }
}

function readInvoke(params: unknown): {
  capabilityId: string
  operation: string
  scope: unknown
  input: unknown
} {
  const base = readCapabilityOp(params)
  if (typeof params !== 'object' || params === null) {
    throw new AppError('INVALID_PARAMS', 'Invalid invoke params')
  }
  return {
    ...base,
    scope: Reflect.get(params, 'scope'),
    input: Reflect.get(params, 'input'),
  }
}

function readErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = Reflect.get(error, 'code')
    if (typeof code === 'string' && code.length > 0) return code
  }
  return 'HOST_BRIDGE_ERROR'
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (error instanceof Error && error.name === 'AbortError') return true
  return false
}

function readRecord(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AppError('VALIDATION', `${label} is invalid`)
  }
  return input as Record<string, unknown>
}

function readRequiredString(
  record: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AppError('VALIDATION', `${label} is invalid`)
  }
  return value
}

export function createModelHostBridgeHandler(registry: {
  supportsProvider(provider: string): boolean
}): HostBridgeCapabilityHandler {
  return {
    getOperationMetadata(operation) {
      if (operation === 'supports_provider') return {
          permissions: [],
          reason: 'Check whether a model provider adapter is registered.',
        }
      return undefined
    },
    invoke(operation, _scope, input) {
      if (operation !== 'supports_provider') {
        throw new AppError('METHOD_NOT_FOUND', `Unknown model operation "${operation}"`)
      }
      const record = readRecord(input, 'Model capability input')
      const provider = readRequiredString(record, 'provider', 'Model capability input')
      return registry.supportsProvider(provider)
    },
  }
}

export function createBrowserHostBridgeHandler(runtime: {
  openPage(
    sessionId: string,
    context: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> | unknown
  navigatePage(
    sessionId: string,
    context: unknown,
    options: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> | unknown
  getPageState(
    sessionId: string,
    context: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> | unknown
  closeSession(sessionId: string): Promise<unknown> | unknown
  closeAllSessions(): void
}): HostBridgeCapabilityHandler {
  const browserOps = new Set([
    'open_page',
    'navigate_page',
    'get_page_state',
    'close_session',
    'close_all_sessions',
  ])
  return {
    getOperationMetadata(operation) {
      if (browserOps.has(operation)) return { permissions: ['browser:control'] }
      return undefined
    },
    async invoke(operation, _scope, input, context) {
      if (operation === 'close_all_sessions') {
        runtime.closeAllSessions()
        return { closed: true }
      }
      const record = readRecord(input, 'Browser capability input')
      const sessionId = readRequiredString(
        record,
        'sessionId',
        'Browser capability input',
      )
      if (operation === 'close_session') {
        await runtime.closeSession(sessionId)
        return { closed: true, sessionId }
      }
      const siteContext =
        typeof record.context === 'object' && record.context !== null
          ? record.context
          : {
              url: typeof record.url === 'string' ? record.url : 'about:blank',
              workspaceRoot:
                typeof record.workspaceRoot === 'string'
                  ? record.workspaceRoot
                  : '',
            }
      if (operation === 'open_page') {
        await runtime.openPage(sessionId, siteContext, context.signal)
        return { opened: true, sessionId }
      }
      if (operation === 'navigate_page') {
        const url = readRequiredString(record, 'url', 'Browser navigate input')
        const result = await runtime.navigatePage(
          sessionId,
          siteContext,
          { url, ...(typeof record.options === 'object' && record.options !== null
            ? record.options as Record<string, unknown>
            : {}) },
          context.signal,
        )
        return { sessionId, result }
      }
      if (operation === 'get_page_state') {
        const state = await runtime.getPageState(
          sessionId,
          siteContext,
          context.signal,
        )
        return { sessionId, state }
      }
      throw new AppError('METHOD_NOT_FOUND', `Unknown browser operation "${operation}"`)
    },
  }
}

export function createAgentHostBridgeHandler(runtime: {
  execute(
    scope: unknown,
    input: unknown,
    context: {
      signal: AbortSignal
      publish(type: string, payload: unknown): Promise<void>
    },
  ): unknown | Promise<unknown>
  health?(): unknown | Promise<unknown>
}): HostBridgeCapabilityHandler {
  return {
    getOperationMetadata(operation) {
      if (operation === 'health') return { permissions: [] }
      if (operation === 'execute') return { permissions: ['agent:execute'] }
      return undefined
    },
    async invoke(operation, scope, input, context) {
      if (operation === 'health') return runtime.health?.() ?? { status: 'healthy' }
      if (operation === 'execute') return runtime.execute(scope, input, {
          signal: context.signal,
          publish: context.publish,
        })
      throw new AppError('METHOD_NOT_FOUND', `Unknown agent operation "${operation}"`)
    },
  }
}
