type ManagedTimerKind = 'animation-frame' | 'interval' | 'timeout'

type TimerCallback = () => void
type AnimationFrameCallback = (time: number) => void

interface TimerHost {
  setTimeout(callback: TimerCallback, delayMs: number): unknown
  clearTimeout(handle: unknown): void
  setInterval(callback: TimerCallback, delayMs: number): unknown
  clearInterval(handle: unknown): void
  requestAnimationFrame?: (callback: AnimationFrameCallback) => number
  cancelAnimationFrame?: (handle: number) => void
}

interface TimerManagerOptions {
  host?: Partial<TimerHost>
  name?: string
}

interface ManagedTimerOptions {
  label?: string
  signal?: AbortSignal
  unref?: boolean
}

interface ManagedTimerHandle {
  readonly id: number
  readonly kind: ManagedTimerKind
  readonly label?: string
}

interface ManagedRepeatingTask {
  readonly handle: ManagedTimerHandle
  readonly isActive: boolean
  cancel(): boolean
}

interface ManagedTimeoutTask {
  readonly handle: ManagedTimerHandle
  readonly isActive: boolean
  cancel(): boolean
}

type ManagedDebouncedCallback<Args extends unknown[]> = ((...args: Args) => void) & {
  readonly isPending: boolean
  cancel(): boolean
  dispose(): void
  flush(): void
}

interface RunWithTimeoutOptions extends ManagedTimerOptions {
  timeoutMessage?: string
}

interface TimerRecord {
  abortCleanup?: () => void
  kind: ManagedTimerKind
  label?: string
  nativeKind: ManagedTimerKind
  nativeHandle: unknown
}

interface NativeTimerWithUnref {
  unref?: () => void
}

function getDefaultTimerHost(): TimerHost {
  const runtime = globalThis as typeof globalThis & Partial<TimerHost>
  return {
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as never),
    setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
    clearInterval: (handle) => globalThis.clearInterval(handle as never),
    requestAnimationFrame: runtime.requestAnimationFrame?.bind(globalThis),
    cancelAnimationFrame: runtime.cancelAnimationFrame?.bind(globalThis),
  }
}

function maybeUnref(handle: unknown, enabled?: boolean): void {
  if (!enabled || typeof handle !== 'object' || handle === null) {
    return
  }

  const timer = handle as NativeTimerWithUnref
  if (typeof timer.unref === 'function') {
    timer.unref()
  }
}

function createNamedError(message: string, name: string): Error {
  const runtime = globalThis as typeof globalThis & {
    DOMException?: new (message?: string, name?: string) => Error
  }
  if (runtime.DOMException) {
    return new runtime.DOMException(message, name)
  }

  const error = new Error(message)
  error.name = name
  return error
}

function createAbortError(): Error {
  return createNamedError('定时器已被中止。', 'AbortError')
}

function createTimeoutError(delayMs: number, message?: string): Error {
  return createNamedError(message ?? `任务已超过 ${normalizeDelay(delayMs)}ms 超时。`, 'TimeoutError')
}

function normalizeDelay(delayMs: number): number {
  return Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0
}

function bindHostMethod<Host extends object, Key extends keyof Host>(
  host: Host,
  key: Key
): Host[Key] {
  const value = host[key]
  return typeof value === 'function' ? value.bind(host) : value
}

/** 统一管理延迟、超时、重复任务和 animation frame 生命周期。 */
class TimerManager {
  private readonly host: TimerHost
  private readonly name: string
  private readonly records = new Map<number, TimerRecord>()
  private disposed = false
  private nextId = 1

  /** 创建临时 manager 执行一次可取消延迟，结束后自动释放。 */
  public static async delay(delayMs: number, options: ManagedTimerOptions = {}): Promise<void> {
    const manager = new TimerManager({ name: options.label ?? 'TimerManager.delay' })
    try {
      await manager.delay(delayMs, options)
    } finally {
      manager.dispose()
    }
  }

  constructor(options: TimerManagerOptions = {}) {
    const defaultHost = getDefaultTimerHost()
    const host = options.host
    this.host = {
      setTimeout: host && 'setTimeout' in host
        ? bindHostMethod(host, 'setTimeout') ?? defaultHost.setTimeout
        : defaultHost.setTimeout,
      clearTimeout: host && 'clearTimeout' in host
        ? bindHostMethod(host, 'clearTimeout') ?? defaultHost.clearTimeout
        : defaultHost.clearTimeout,
      setInterval: host && 'setInterval' in host
        ? bindHostMethod(host, 'setInterval') ?? defaultHost.setInterval
        : defaultHost.setInterval,
      clearInterval: host && 'clearInterval' in host
        ? bindHostMethod(host, 'clearInterval') ?? defaultHost.clearInterval
        : defaultHost.clearInterval,
      requestAnimationFrame: host && 'requestAnimationFrame' in host
        ? bindHostMethod(host, 'requestAnimationFrame')
        : defaultHost.requestAnimationFrame,
      cancelAnimationFrame: host && 'cancelAnimationFrame' in host
        ? bindHostMethod(host, 'cancelAnimationFrame')
        : defaultHost.cancelAnimationFrame,
    }
    this.name = options.name ?? 'TimerManager'
  }

  /** 返回当前 manager 是否已经释放。 */
  get isDisposed(): boolean {
    return this.disposed
  }

  /** 返回仍在登记中的 timeout、interval 和 animation frame 数量。 */
  get size(): number {
    return this.records.size
  }

  /** 登记一次性 timeout，并让其跟随 signal 或 manager dispose 自动取消。 */
  public setTimeout(
    callback: TimerCallback,
    delayMs: number,
    options: ManagedTimerOptions = {}
  ): ManagedTimerHandle {
    this.assertActive()
    const handle = this.createHandle('timeout', options.label)
    const nativeHandle = this.host.setTimeout(() => {
      this.takeRecord(handle)?.abortCleanup?.()
      callback()
    }, normalizeDelay(delayMs))

    maybeUnref(nativeHandle, options.unref)
    this.track(handle, nativeHandle, 'timeout', options)
    return handle
  }

  /** 取消由当前 manager 登记的一次性 timeout。 */
  public clearTimeout(handle?: LooseOptional<ManagedTimerHandle>): boolean {
    return this.clear(handle, 'timeout')
  }

  /** 登记重复 interval，并让其跟随 signal 或 manager dispose 自动取消。 */
  public setInterval(
    callback: TimerCallback,
    delayMs: number,
    options: ManagedTimerOptions = {}
  ): ManagedTimerHandle {
    this.assertActive()
    const handle = this.createHandle('interval', options.label)
    const nativeHandle = this.host.setInterval(callback, normalizeDelay(delayMs))

    maybeUnref(nativeHandle, options.unref)
    this.track(handle, nativeHandle, 'interval', options)
    return handle
  }

  /** 取消由当前 manager 登记的重复 interval。 */
  public clearInterval(handle?: LooseOptional<ManagedTimerHandle>): boolean {
    return this.clear(handle, 'interval')
  }

  /** 创建带 cancel/isActive 控制面的单次延迟任务。 */
  public createTimeoutTask(
    callback: TimerCallback,
    delayMs: number,
    options: ManagedTimerOptions = {}
  ): ManagedTimeoutTask {
    const handle = this.setTimeout(callback, delayMs, options)
    const manager = this
    return {
      handle,
      get isActive() {
        return manager.has(handle)
      },
      cancel: () => manager.clearTimeout(handle),
    }
  }

  /** 创建带 cancel/isActive 控制面的重复任务。 */
  public createRepeatingTask(
    callback: TimerCallback,
    delayMs: number,
    options: ManagedTimerOptions = {}
  ): ManagedRepeatingTask {
    const handle = this.setInterval(callback, delayMs, options)
    const manager = this
    return {
      handle,
      get isActive() {
        return manager.has(handle)
      },
      cancel: () => manager.clearInterval(handle),
    }
  }

  /** 创建防抖回调，支持 cancel、flush 和 dispose，避免组件里散落 timeout 状态。 */
  public createDebouncedCallback<Args extends unknown[]>(
    callback: (...args: Args) => void,
    delayMs: number,
    options: ManagedTimerOptions = {}
  ): ManagedDebouncedCallback<Args> {
    let handle: LooseOptional<ManagedTimerHandle> = null
    let latestArgs: LooseOptional<Args> = null

    const cancel = (): boolean => {
      latestArgs = null
      const cleared = this.clearTimeout(handle)
      handle = null
      return cleared
    }
    const flush = (): void => {
      if (!latestArgs) {
        return
      }

      const args = latestArgs
      this.clearTimeout(handle)
      handle = null
      latestArgs = null
      callback(...args)
    }
    const debounced = ((...args: Args): void => {
      latestArgs = args
      this.clearTimeout(handle)
      handle = this.setTimeout(flush, delayMs, options)
    }) as ManagedDebouncedCallback<Args>

    Object.defineProperty(debounced, 'isPending', {
      get: () => this.has(handle),
    })
    debounced.cancel = cancel
    debounced.dispose = () => {
      cancel()
    }
    debounced.flush = flush

    return debounced
  }

  /** 登记原生 requestAnimationFrame；当前环境不支持时直接报错，不使用 timeout 模拟。 */
  public requestAnimationFrame(
    callback: AnimationFrameCallback,
    options: ManagedTimerOptions = {}
  ): ManagedTimerHandle {
    this.assertActive()
    this.assertAnimationFrameSupport()
    const handle = this.createHandle('animation-frame', options.label)
    const nativeHandle = this.host.requestAnimationFrame?.((time) => {
      this.takeRecord(handle)?.abortCleanup?.()
      callback(time)
    })

    this.track(handle, nativeHandle, 'animation-frame', options)
    return handle
  }

  /** 取消由当前 manager 登记的原生 animation frame。 */
  public cancelAnimationFrame(handle?: LooseOptional<ManagedTimerHandle>): boolean {
    return this.clear(handle, 'animation-frame')
  }

  /** 返回一个可被 AbortSignal 中止的 Promise 延迟。 */
  public delay(delayMs: number, options: ManagedTimerOptions = {}): Promise<void> {
    this.assertActive()
    const { signal } = options
    if (signal?.aborted) {
      return Promise.reject(createAbortError())
    }

    return new Promise((resolve, reject) => {
      let handle: LooseOptional<ManagedTimerHandle> = null
      const cleanup = (): void => {
        if (signal) {
          signal.removeEventListener('abort', onAbort)
        }
      }
      const onAbort = (): void => {
        if (handle) {
          this.clearTimeout(handle)
        }
        cleanup()
        reject(createAbortError())
      }

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true })
      }

      handle = this.setTimeout(
        () => {
          cleanup()
          resolve()
        },
        delayMs,
        {
          ...options,
          signal: undefined,
        }
      )
    })
  }

  /** 运行一个接收 AbortSignal 的任务，超时或外部中止时自动取消登记并拒绝。 */
  public async runWithTimeout<T>(
    task: (signal: AbortSignal) => Promise<T> | T,
    timeoutMs: number,
    options: RunWithTimeoutOptions = {}
  ): Promise<T> {
    this.assertActive()
    const controller = new AbortController()
    const abortFromSignal = (): void => {
      controller.abort(createAbortError())
    }
    if (options.signal?.aborted) {
      throw createAbortError()
    }
    options.signal?.addEventListener('abort', abortFromSignal, { once: true })

    const timeout = this.setTimeout(
      () => {
        controller.abort(createTimeoutError(timeoutMs, options.timeoutMessage))
      },
      timeoutMs,
      {
        ...options,
        signal: undefined,
      }
    )
    const abortPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          reject(controller.signal.reason ?? createAbortError())
        },
        { once: true }
      )
    })

    try {
      return await Promise.race([Promise.resolve(task(controller.signal)), abortPromise])
    } finally {
      options.signal?.removeEventListener('abort', abortFromSignal)
      this.clearTimeout(timeout)
    }
  }

  /** 取消任意由当前 manager 登记的任务，可按类型校验。 */
  public clear(handle?: LooseOptional<ManagedTimerHandle>, expectedKind?: ManagedTimerKind): boolean {
    if (!handle) {
      return false
    }

    const record = this.records.get(handle.id)
    if (!record || record.kind !== handle.kind) {
      return false
    }
    if (expectedKind && record.kind !== expectedKind) {
      return false
    }

    this.records.delete(handle.id)
    record.abortCleanup?.()
    this.clearNative(record)
    return true
  }

  /** 按类型或全部清理当前 manager 持有的任务。 */
  public clearAll(kind?: ManagedTimerKind): void {
    for (const [id, record] of this.records) {
      if (kind && record.kind !== kind) {
        continue
      }

      this.records.delete(id)
      record.abortCleanup?.()
      this.clearNative(record)
    }
  }

  /** 判断某个 handle 是否仍由当前 manager 持有。 */
  public has(handle?: LooseOptional<ManagedTimerHandle>): boolean {
    return Boolean(handle && this.records.has(handle.id))
  }

  /** 释放当前 manager，并取消所有仍在登记中的任务。 */
  public dispose(): void {
    if (this.disposed) {
      return
    }

    this.disposed = true
    this.clearAll()
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error(`${this.name} 已释放。`)
    }
  }

  private assertAnimationFrameSupport(): void {
    if (!this.host.requestAnimationFrame || !this.host.cancelAnimationFrame) {
      throw new Error(`${this.name} 当前运行环境不支持原生 requestAnimationFrame。`)
    }
  }

  private takeRecord(handle: ManagedTimerHandle): LooseOptional<TimerRecord> {
    const record = this.records.get(handle.id)
    this.records.delete(handle.id)
    return record
  }

  private createHandle(kind: ManagedTimerKind, label?: string): ManagedTimerHandle {
    return {
      id: this.nextId++,
      kind,
      label,
    }
  }

  private track(
    handle: ManagedTimerHandle,
    nativeHandle: LooseOptional<unknown>,
    nativeKind: ManagedTimerKind,
    options: ManagedTimerOptions
  ): void {
    if (nativeHandle === undefined || nativeHandle === null) {
      return
    }

    if (options.signal?.aborted) {
      this.clearNative({
        nativeKind,
        nativeHandle,
      })
      return
    }

    const abortCleanup = options.signal ? this.bindAbortSignal(handle, options.signal) : undefined
    this.records.set(handle.id, {
      abortCleanup,
      kind: handle.kind,
      label: options.label,
      nativeKind,
      nativeHandle,
    })
  }

  private bindAbortSignal(handle: ManagedTimerHandle, signal: AbortSignal): () => void {
    const onAbort = (): void => {
      this.clear(handle)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    return () => signal.removeEventListener('abort', onAbort)
  }

  private clearNative(record: Pick<TimerRecord, 'nativeHandle' | 'nativeKind'>): void {
    if (record.nativeKind === 'interval') {
      this.host.clearInterval(record.nativeHandle)
      return
    }

    if (record.nativeKind === 'animation-frame') {
      this.host.cancelAnimationFrame?.(Number(record.nativeHandle))
      return
    }

    this.host.clearTimeout(record.nativeHandle)
  }
}

export { TimerManager }
export type {
  ManagedDebouncedCallback,
  ManagedRepeatingTask,
  ManagedTimeoutTask,
  ManagedTimerHandle,
  ManagedTimerKind,
  ManagedTimerOptions,
  RunWithTimeoutOptions,
  TimerHost,
  TimerManagerOptions,
}
