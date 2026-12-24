import { randomUUID } from 'node:crypto'

import { FeatureActionTextLimit, type FeatureActionReceipt } from '@velaros/ipc/feature-actions'
import { AppError } from '@velaros-ai/velaros/core/error'
import { app, session, type Session, WebContentsView } from 'electron'
import { z } from 'zod'

import { userFacingError } from '@shared/UserFacingError'
import type { FeatureActionRunner } from '../../application/services/FeatureActionService'

const MaxActions = 4
const DeadlineMs = 5000

// 只有固定的 Worker 接收私有回复端口。作者模块只收到操作入参。
const WorkerSource = `
self.onmessage = async ({ data: { operation, input, json, hasInput }, ports: [port] }) => {
  const send = port.postMessage.bind(port)
  const finite = Number.isFinite
  const stringify = JSON.stringify
  const encoder = new TextEncoder()
  const encode = encoder.encode.bind(encoder)
  let exports
  try {
    exports = await import('./operation.mjs')
  } catch {
    send({ error: 'module' })
    return
  }
  if (typeof exports[operation] !== 'function') {
    send({ error: 'module' })
    return
  }
  try {
    const value = hasInput ? await exports[operation](input) : await exports[operation]()
    if (json) {
      const text = stringify(value === undefined ? null : value)
      if (typeof text === 'string' && text.length <= ${FeatureActionTextLimit} && encode(text).byteLength <= ${FeatureActionTextLimit}) send({ kind: 'json', text })
      else send({ error: 'result' })
    }
    else if (value === undefined) send({ kind: 'none' })
    else if (value === null || typeof value === 'boolean' ||
      (typeof value === 'number' && finite(value)) ||
      (typeof value === 'string' && value.length <= ${FeatureActionTextLimit})) send({ kind: 'inline', value })
    else send({ error: 'result' })
  } catch {
    send({ error: 'execution' })
  }
}`

// 受信页面通过专属 JSON 资源取入参，只执行这一段固定代码。
const Dispatch = `(async () => {
  const request = await (await fetch('./input.json')).json()
  return new Promise((resolve) => {
    const worker = new Worker('./worker.mjs', { type: 'module' })
    const channel = new MessageChannel()
    const finish = (receipt) => { channel.port1.close(); worker.terminate(); resolve(receipt) }
    channel.port1.onmessage = ({ data }) => finish(data)
    channel.port1.onmessageerror = () => finish({ error: 'result' })
    worker.onerror = () => finish({ error: 'module' })
    worker.postMessage(request, [channel.port2])
  })
})()`

const Reply = z.union([
  z.strictObject({
    kind: z.literal('inline'),
    value: z.union([z.string().max(FeatureActionTextLimit), z.number(), z.boolean(), z.null()]),
  }),
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({ kind: z.literal('json'), text: z.string().max(FeatureActionTextLimit) }),
  z.strictObject({ error: z.enum(['module', 'execution', 'result']) }),
])

/** 临时内存源只提供本次请求的文本数据、固定页面、Worker 和一个 ESM。所有其他请求在网络前拒绝。 */
export class FeatureActionSandbox implements FeatureActionRunner {
  private readonly invocations = new Map<string, { source: string; request: string }>()
  private partition?: Session

  private prepareSession(): Session {
    if (this.partition) return this.partition
    const partition = session.fromPartition(`feature-action-${randomUUID()}`, { cache: false })
    partition.setPermissionCheckHandler(() => false)
    partition.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
    partition.setDevicePermissionHandler(() => false)
    partition.on('will-download', (event) => event.preventDefault())
    partition.webRequest.onBeforeRequest((request, reply) => {
      const { origin, pathname, href } = new URL(request.url)
      reply({
        cancel:
          request.method !== 'GET' || !this.invocations.has(origin) || href !== origin + pathname,
      })
    })
    partition.protocol.handle('https', (request) => {
      const { origin, pathname } = new URL(request.url)
      const invocation = this.invocations.get(origin)
      if (!invocation || request.method !== 'GET') return new Response(null, { status: 403 })
      const page = pathname === '/'
      const headers = {
        'Content-Security-Policy': [
          "default-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
          ...(page
            ? [`worker-src ${origin}/worker.mjs`, `connect-src ${origin}/input.json`]
            : [`script-src ${origin}/operation.mjs`, "worker-src 'none'", "connect-src 'none'"]),
        ].join('; '),
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      }
      switch (pathname) {
        case '/':
          return new Response('<!doctype html><meta charset=utf-8>', {
            headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
          })
        case '/input.json':
          return new Response(invocation.request, {
            headers: { ...headers, 'Content-Type': 'application/json' },
          })
        case '/worker.mjs':
        case '/operation.mjs':
          return new Response(pathname === '/worker.mjs' ? WorkerSource : invocation.source, {
            headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' },
          })
        default:
          return new Response(null, { status: 404 })
      }
    })
    this.partition = partition
    return partition
  }

  public async run(
    source: string,
    operation: string,
    input: Nullable<Readonly<Record<string, string>>>,
    signal: AbortSignal
  ): Promise<FeatureActionReceipt> {
    const receipt = await this.dispatch(source, operation, input, input !== null, false, signal)
    if (receipt.kind === 'json') throw new AppError('VALIDATION', 'Invalid Feature action reply')
    return receipt
  }

  /** 公共 API 复用同一隔离 Worker；只向宿主返回有界 JSON，再对照操作声明校验。 */
  public async runJson(
    source: string,
    operation: string,
    input: unknown,
    hasInput: boolean,
    signal: AbortSignal
  ): Promise<unknown> {
    const receipt = await this.dispatch(source, operation, input, hasInput, true, signal)
    if (receipt.kind !== 'json') throw new AppError('VALIDATION', 'Invalid Feature API reply')
    return JSON.parse(receipt.text)
  }

  private async dispatch(
    source: string,
    operation: string,
    input: unknown,
    hasInput: boolean,
    json: boolean,
    signal: AbortSignal
  ) {
    signal.throwIfAborted()
    if (app.commandLine.hasSwitch('no-sandbox'))
      throw userFacingError('UNAVAILABLE', 'Chromium sandbox is disabled', {
        key: 'featureActions.unavailable',
      })
    if (this.invocations.size >= MaxActions)
      throw new AppError('LIMIT', 'Too many concurrent Feature actions')
    const partition = this.prepareSession()
    const origin = `https://${randomUUID()}.invalid`
    const view = new WebContentsView({
      webPreferences: {
        session: partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        devTools: false,
        backgroundThrottling: false,
      },
    })
    const contents = view.webContents
    this.invocations.set(origin, {
      source,
      request: JSON.stringify({ operation, input, json, hasInput }),
    })
    const stopped = Promise.withResolvers<never>()
    const deadline = AbortSignal.timeout(DeadlineMs)
    const cancellation = AbortSignal.any([signal, deadline])
    const abort = (): void =>
      stopped.reject(
        signal.aborted
          ? signal.reason
          : userFacingError('TIMEOUT', 'Feature action timed out', {
              key: 'featureActions.timeout',
            })
      )
    const closed = (): void =>
      stopped.reject(new AppError('EXECUTION_FAILED', 'Feature action sandbox closed'))
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.once('render-process-gone', closed)
    contents.once('destroyed', closed)
    cancellation.addEventListener('abort', abort, { once: true })
    try {
      const execute = async (): Promise<unknown> => {
        await contents.loadURL(`${origin}/`)
        cancellation.throwIfAborted()
        return contents.executeJavaScript(Dispatch)
      }
      const result = Reply.parse(await Promise.race([execute(), stopped.promise]))
      if ('error' in result) {
        switch (result.error) {
          case 'module':
            throw userFacingError(
              'UNAVAILABLE',
              'This action requires a self-contained browser module with a named operation',
              { key: 'featureActions.unsupported' }
            )
          case 'result':
            throw userFacingError(
              'UNAVAILABLE',
              'Feature operation returned an unsupported or oversized result',
              {
                key: 'featureActions.invalidResult',
              }
            )
          case 'execution':
            throw userFacingError(
              'EXECUTION_FAILED',
              'Feature action execution failed in the browser sandbox',
              { key: 'settings.featureOperationFailed' }
            )
        }
      }
      return result
    } finally {
      this.invocations.delete(origin)
      cancellation.removeEventListener('abort', abort)
      contents.removeListener('render-process-gone', closed)
      contents.removeListener('destroyed', closed)
      if (!view.webContents.isDestroyed()) view.webContents.close()
      await partition.clearStorageData({ origin })
    }
  }
}
