import { userFacingError } from '@shared/errors/UserFacingError'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { BrowserSiteContext, ElectronBrowserRuntimeApi } from '@velaros-ai/velaros/browser'
import { resolveBrowserRuntimeSessionId, type ChatBrowserPreviewStreamRequest } from '@velaros/ipc'
import type { SessionLease } from '../../domain/types/AccountTypes'
import { rejectedReasons } from '../../utils/async'
import type {
  BrowserPreviewAvailability,
  BrowserPreviewClient,
  BrowserPreviewStream,
} from '../../domain/types/BrowserPreviewTypes'

export interface BrowserPreviewServiceOptions {
  createLease(): SessionLease
  automationMode(): string
  context(sessionId: string): Nullable<BrowserSiteContext>
  source: Partial<
    Pick<ElectronBrowserRuntimeApi, 'startPreviewFrameStream' | 'stopPreviewFrameStream'>
  >
}

/** 窗口预览订阅的唯一所有者；同窗口替换串行收尾，同浏览器会话只持有一条流。 */
export interface BrowserPreviewServiceApi {
  describe(): BrowserPreviewAvailability
  start(client: BrowserPreviewClient, request: ChatBrowserPreviewStreamRequest): Promise<void>
  stop(clientId: number): Promise<void>
  interrupt(): Promise<void>
  close(): Promise<void>
}

export class BrowserPreviewService implements BrowserPreviewServiceApi {
  private readonly clients = new Map<number, BrowserPreviewStream>()
  private readonly sessions = new Map<string, BrowserPreviewStream>()
  private readonly log = Log.tag('BrowserPreviewService')
  private interrupting?: Promise<void>
  private closing?: Promise<void>

  constructor(private readonly options: BrowserPreviewServiceOptions) {}

  public describe(): BrowserPreviewAvailability {
    const source = this.options.source
    if (!source.startPreviewFrameStream || !source.stopPreviewFrameStream)
      return {
        available: false,
        reason: 'no-frame-port',
        message: '当前宿主未装配浏览器取帧端口，画中画观察窗不可用。',
      }
    if (this.options.automationMode() !== 'external')
      return {
        available: false,
        reason: 'not-external-mode',
        message: '观察窗需要外部浏览器模式，请在设置中切换浏览器自动化方式。',
      }
    return { available: true, reason: 'ok', message: '取帧可用（外部浏览器模式）。' }
  }

  public async start(
    client: BrowserPreviewClient,
    request: ChatBrowserPreviewStreamRequest
  ): Promise<void> {
    if (this.closing || this.interrupting)
      throw new AppError('UNAVAILABLE', 'Browser preview is stopping.')
    const authorization = this.options.createLease()
    if (client.isDestroyed()) throw new AppError('UNAVAILABLE', 'Browser preview window is closed.')
    const previous = this.clients.get(client.id)
    const priorStop = previous ? this.release(previous) : Promise.resolve()
    const ready = Promise.withResolvers<void>()
    const stream: BrowserPreviewStream = {
      client,
      sessionId: resolveBrowserRuntimeSessionId(request),
      controller: new AbortController(),
      ready: ready.promise,
      detach: () => undefined,
      started: false,
    }
    this.clients.set(client.id, stream)
    try {
      stream.detach = client.onDestroyed(() => {
        void this.release(stream).catch((error) =>
          this.log.error('Preview window cleanup failed', AppError.from(error))
        )
      })
      // 在让出执行权之前固定调用参数；后续替换只处理自己的流。
      const options = { maxWidth: request.maxWidth, quality: request.quality }
      await priorStop
      this.assertCurrent(stream, authorization)
      const availability = this.describe()
      if (!availability.available)
        throw userFacingError('UNAVAILABLE', availability.message, {
          key:
            availability.reason === 'no-frame-port'
              ? 'errors.browserPreview.noFramePort'
              : 'errors.browserPreview.externalModeRequired',
        })
      const context = this.options.context(stream.sessionId)
      if (!context)
        throw userFacingError('NOT_FOUND', 'Browser session has no bound site yet.', {
          key: 'errors.browserPreview.sitePending',
        })
      if (this.sessions.has(stream.sessionId))
        throw new AppError('CONFLICT', 'Browser session already has a preview subscriber.')
      this.sessions.set(stream.sessionId, stream)
      await this.options.source.startPreviewFrameStream!(
        stream.sessionId,
        context,
        options,
        (event) => {
          if (!stream.controller.signal.aborted && !client.isDestroyed()) client.send(event)
        },
        stream.controller.signal
      )
      stream.started = true
      this.assertCurrent(stream, authorization)
    } catch (error) {
      ready.resolve()
      try {
        await this.release(stream)
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Browser preview startup and cleanup failed.'
        )
      }
      throw error
    } finally {
      ready.resolve()
    }
  }

  public stop(clientId: number): Promise<void> {
    const stream = this.clients.get(clientId)
    return stream ? this.release(stream) : Promise.resolve()
  }

  public interrupt(): Promise<void> {
    if (this.closing) return this.closing
    if (this.interrupting) return this.interrupting
    const completion = Promise.withResolvers<void>()
    this.interrupting = completion.promise
    void this.drain()
      .then(completion.resolve, completion.reject)
      .finally(() => {
        if (this.interrupting === completion.promise) this.interrupting = undefined
      })
    return completion.promise
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    void (this.interrupting ?? this.drain()).then(completion.resolve, completion.reject)
    return completion.promise
  }

  private assertCurrent(stream: BrowserPreviewStream, authorization: SessionLease): void {
    stream.controller.signal.throwIfAborted()
    authorization.assertCurrent()
    if (stream.client.isDestroyed())
      throw new AppError('UNAVAILABLE', 'Browser preview window is closed.')
  }

  private release(stream: BrowserPreviewStream): Promise<void> {
    if (stream.stopped) return stream.stopped
    const completion = Promise.withResolvers<void>()
    stream.stopped = completion.promise
    stream.controller.abort(new AppError('ABORTED', 'Browser preview stopped.'))
    stream.detach()
    void stream.ready
      .then(async () => {
        try {
          if (stream.started) await this.options.source.stopPreviewFrameStream!(stream.sessionId)
        } finally {
          if (this.sessions.get(stream.sessionId) === stream) this.sessions.delete(stream.sessionId)
          if (this.clients.get(stream.client.id) === stream) this.clients.delete(stream.client.id)
        }
      })
      .then(completion.resolve, completion.reject)
    return completion.promise
  }

  private async drain(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.clients.values()].map((stream) => this.release(stream))
    )
    const failures = rejectedReasons(results)
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Browser previews failed to stop.')
  }
}
