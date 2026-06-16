import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'

import { type ComputerHelperLaunchSpec,resolveComputerHelper } from './ComputerHelperResolver'
import {
  decodeComputerResponse,
  drainResponseLines,
  encodeComputerRequest,
} from './ComputerSidecarProtocol'
import type {
  ComputerAvailability,
  ComputerClickResult,
  ComputerCommand,
  ComputerKeyResult,
  ComputerMoveResult,
  ComputerPermissionStatus,
  ComputerScreenshot,
  ComputerScreenSize,
  ComputerTypeResult,
} from './types'

/** Minimal child-process surface the manager depends on (injectable for tests). */
export interface ComputerSidecarProcess {
  stdin: { write(chunk: string): void; end(): void }
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): void }
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): void }
  on(event: 'error', listener: (error: Error) => void): void
  on(event: 'exit', listener: (code: number | null) => void): void
  kill(signal?: NodeJS.Signals): void
}

export type ComputerSidecarSpawner = (
  spec: ComputerHelperLaunchSpec
) => ComputerSidecarProcess

export interface ComputerSidecarManagerOptions {
  /** Override helper resolution (testing or custom packaging). */
  resolveHelper?: () => ComputerHelperLaunchSpec | null
  /** Override process spawning (tests inject a fake duplex). */
  spawnProcess?: ComputerSidecarSpawner
  /** Per-request timeout in ms. Default 15000. */
  requestTimeoutMs?: number
  /** Optional logger sink for diagnostics. */
  onLog?: (message: string) => void
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

function defaultSpawner(spec: ComputerHelperLaunchSpec): ComputerSidecarProcess {
  const child: ChildProcessWithoutNullStreams = spawn(
    spec.pythonCommand,
    [spec.helperScript],
    {
      cwd: spec.runtimeDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' },
    }
  )
  return child
}

/**
 * Long-lived manager for the OS-level desktop-control Python sidecar.
 *
 * Responsibilities (Phase 1):
 *  - lazily spawn the platform helper and complete a readiness handshake,
 *  - correlate JSON request/response pairs over the stdio protocol,
 *  - expose typed Phase 1 actions (screenshot/screen_size/move/click/type/key),
 *  - report graceful "unavailable" status when Python/deps/display are missing,
 *  - dispose cleanly.
 *
 * The manager never auto-spawns until an action (or `ensureAvailable`) is called,
 * so importing it in tests/CI is side-effect free.
 */
export class ComputerSidecarManager {
  private readonly resolveHelper: () => ComputerHelperLaunchSpec | null
  private readonly spawnProcess: ComputerSidecarSpawner
  private readonly requestTimeoutMs: number
  private readonly onLog?: (message: string) => void

  private child: ComputerSidecarProcess | null = null
  private startPromise: Promise<void> | null = null
  private stdoutBuffer = ''
  private stderrBuffer = ''
  private ready = false
  private disposed = false
  private nextRequestId = 1
  private readonly pending = new Map<number, PendingRequest>()

  constructor(options: ComputerSidecarManagerOptions = {}) {
    this.resolveHelper = options.resolveHelper ?? (() => resolveComputerHelper())
    this.spawnProcess = options.spawnProcess ?? defaultSpawner
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.onLog = options.onLog
  }

  /** True once the sidecar handshake has completed. */
  public isReady(): boolean {
    return this.ready
  }

  /**
   * Probe whether desktop control can run: resolves the helper, starts it, and
   * runs `check`. Never throws — returns a structured availability result.
   */
  public async ensureAvailable(): Promise<ComputerAvailability> {
    const spec = this.resolveHelper()
    if (!spec) return {
        available: false,
        reason:
          process.platform === 'linux' ? 'unsupported-platform' : 'helper-missing',
        detail:
          process.platform === 'linux'
            ? 'Linux desktop control is not supported in Phase 1.'
            : 'Desktop-control helper script was not found.',
      }

    try {
      await this.start()
    } catch (error) {
      return {
        available: false,
        reason: this.classifyStartError(error as Error),
        detail: (error as Error).message,
      }
    }

    try {
      const permissions = await this.request<ComputerPermissionStatus>('check', {})
      const permissionMissing =
        permissions.accessibility === false || permissions.screenRecording === false
      return {
        available: !permissionMissing,
        reason: permissionMissing ? 'permission-missing' : 'available',
        detail: permissionMissing
          ? 'Desktop control requires Accessibility and Screen Recording permissions.'
          : null,
        permissions,
      }
    } catch (error) {
      return {
        available: false,
        reason: 'dependencies-missing',
        detail: (error as Error).message,
      }
    }
  }

  public async screenSize(): Promise<ComputerScreenSize> {
    return this.request<ComputerScreenSize>('screen_size', {})
  }

  public async screenshot(
    options: { targetWidth?: number; targetHeight?: number; quality?: number } = {}
  ): Promise<ComputerScreenshot> {
    return this.request<ComputerScreenshot>('screenshot', { ...options })
  }

  public async mouseMove(x: number, y: number): Promise<ComputerMoveResult> {
    return this.request<ComputerMoveResult>('mouse_move', { x, y })
  }

  public async leftClick(
    x: number,
    y: number,
    options: { button?: 'left' | 'right' | 'middle'; count?: number } = {}
  ): Promise<ComputerClickResult> {
    return this.request<ComputerClickResult>('left_click', { x, y, ...options })
  }

  public async typeText(text: string): Promise<ComputerTypeResult> {
    return this.request<ComputerTypeResult>('type', { text })
  }

  public async key(keys: string): Promise<ComputerKeyResult> {
    return this.request<ComputerKeyResult>('key', { keys })
  }

  /** Send a command and await its correlated response. Starts the sidecar lazily. */
  public async request<TResult>(
    command: ComputerCommand,
    payload: Record<string, unknown>
  ): Promise<TResult> {
    if (this.disposed) throw new Error('Computer sidecar has been disposed')
    await this.start()

    const id = this.nextRequestId++
    return new Promise<TResult>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectPromise(new Error(`Computer sidecar request "${command}" timed out`))
      }, this.requestTimeoutMs)

      this.pending.set(id, {
        resolve: (value) => resolvePromise(value as TResult),
        reject: rejectPromise,
        timer,
      })

      try {
        this.child!.stdin.write(encodeComputerRequest(id, command, payload))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        rejectPromise(error as Error)
      }
    })
  }

  /** Idempotently start the sidecar and wait for the readiness handshake. */
  public start(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('Computer sidecar has been disposed'))
    if (this.ready) return Promise.resolve()
    if (this.startPromise) return this.startPromise

    this.startPromise = new Promise<void>((resolvePromise, rejectPromise) => {
      const spec = this.resolveHelper()
      if (!spec) {
        rejectPromise(new Error('Desktop-control helper script was not found.'))
        return
      }

      let child: ComputerSidecarProcess
      try {
        child = this.spawnProcess(spec)
      } catch (error) {
        rejectPromise(error as Error)
        return
      }
      this.child = child

      let settled = false
      const onReady = () => {
        if (settled) return
        settled = true
        this.ready = true
        resolvePromise()
      }
      const onFail = (error: Error) => {
        if (settled) return
        settled = true
        this.teardown()
        rejectPromise(error)
      }

      child.stdout.on('data', (chunk) => {
        this.handleStdout(String(chunk), onReady)
      })
      child.stderr.on('data', (chunk) => {
        this.stderrBuffer += String(chunk)
        if (this.stderrBuffer.length > 8_000) {
          this.stderrBuffer = this.stderrBuffer.slice(-8_000)
        }
      })
      child.on('error', (error) => {
        this.log(`sidecar process error: ${error.message}`)
        onFail(error)
      })
      child.on('exit', (code) => {
        this.log(`sidecar exited with code ${code ?? 'null'}`)
        const reason =
          this.stderrBuffer.trim() ||
          `Computer sidecar exited before becoming ready (code ${code ?? 'null'}).`
        onFail(new Error(reason))
        this.rejectAllPending(new Error('Computer sidecar exited.'))
      })
    })

    return this.startPromise
  }

  /** Terminate the sidecar and reject any in-flight requests. */
  public dispose(): void {
    this.disposed = true
    this.rejectAllPending(new Error('Computer sidecar disposed.'))
    this.teardown()
  }

  private handleStdout(chunk: string, onReady: () => void): void {
    this.stdoutBuffer += chunk
    const { lines, rest } = drainResponseLines(this.stdoutBuffer)
    this.stdoutBuffer = rest

    for (const line of lines) {
      let response
      try {
        response = decodeComputerResponse(line)
      } catch (error) {
        this.log(`failed to decode sidecar line: ${(error as Error).message}`)
        continue
      }

      // id=0 is the readiness handshake emitted at startup.
      if (response.id === 0) {
        onReady()
        continue
      }

      if (response.id === null) continue
      const pending = this.pending.get(response.id)
      if (!pending) continue
      this.pending.delete(response.id)
      clearTimeout(pending.timer)

      if (response.ok) {
        pending.resolve(response.result)
      } else {
        pending.reject(new Error(`${response.error.code}: ${response.error.message}`))
      }
    }
  }

  private classifyStartError(error: Error): ComputerAvailability['reason'] {
    const message = error.message.toLowerCase()
    if (message.includes('enoent') || message.includes('not found')) return 'python-missing'
    if (message.includes('modulenotfounderror') || message.includes('no module named'))
      return 'dependencies-missing'
    return 'spawn-failed'
  }

  private rejectAllPending(error: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private teardown(): void {
    this.ready = false
    this.startPromise = null
    if (this.child) {
      try {
        this.child.stdin.end()
      } catch {
        // ignore
      }
      try {
        this.child.kill('SIGTERM')
      } catch {
        // ignore
      }
      this.child = null
    }
  }

  private log(message: string): void {
    this.onLog?.(`[computer-sidecar] ${message}`)
  }
}
