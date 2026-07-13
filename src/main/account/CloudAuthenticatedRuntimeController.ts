import type { VelarHookHttpEndpoint } from '@velaros/core/types'

import type { CloudSessionAccess } from './CloudSessionAccess'

const CloudSessionEndedReason = 'VelarOS 登录状态已失效。'

interface AuthenticatedRuntimeScheduler {
  start(): void
  pause(reason?: string): void
  stop(): void
}

interface AuthenticatedRuntimeHookServer {
  start(): Promise<VelarHookHttpEndpoint>
  stop(): Promise<void>
}

interface AuthenticatedRuntimeExecution {
  abortAllActive(reason?: string): readonly string[]
}

interface CloudAuthenticatedRuntimeControllerOptions {
  readonly access: CloudSessionAccess
  readonly scheduler: AuthenticatedRuntimeScheduler
  readonly hookServer: AuthenticatedRuntimeHookServer
  readonly execution: AuthenticatedRuntimeExecution
  readonly onHookEndpointChanged?: (endpoint: VelarHookHttpEndpoint | null) => void
  readonly onError?: (error: unknown) => void
}

/** 让可执行 agent 的主进程资源严格跟随已验证 Cloud 会话启停。 */
export class CloudAuthenticatedRuntimeController {
  readonly #options: CloudAuthenticatedRuntimeControllerOptions
  #disposed = false
  #started = false
  #transitionTail: Promise<void> = Promise.resolve()
  #unsubscribe: (() => void) | null = null

  public constructor(options: CloudAuthenticatedRuntimeControllerOptions) {
    this.#options = options
  }

  public async start(): Promise<void> {
    if (!this.#started) {
      this.#started = true
      this.#unsubscribe = this.#options.access.subscribe((authenticated) => {
        this.#scheduleTransition(authenticated)
      })
    }
    await this.waitForIdle()
  }

  public waitForIdle(): Promise<void> {
    return this.#transitionTail
  }

  public async disposeAsync(): Promise<void> {
    this.#beginDispose()
    await this.waitForIdle()
  }

  public dispose(): void {
    this.#beginDispose()
  }

  #scheduleTransition(authenticated: boolean): void {
    if (!authenticated) this.#disableExecutionImmediately()
    const transition = this.#transitionTail.then(async () => {
      if (authenticated) {
        if (this.#disposed || !this.#options.access.authenticated) return
        this.#options.scheduler.start()
        const endpoint = await this.#options.hookServer.start()
        if (!this.#disposed && this.#options.access.authenticated) {
          this.#options.onHookEndpointChanged?.(endpoint)
        }
        return
      }
      await this.#options.hookServer.stop()
    })
    this.#transitionTail = transition.catch((error) => {
      this.#options.onError?.(error)
    })
  }

  #disableExecutionImmediately(): void {
    this.#options.onHookEndpointChanged?.(null)
    this.#options.scheduler.pause(CloudSessionEndedReason)
    this.#options.execution.abortAllActive(CloudSessionEndedReason)
  }

  #beginDispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#unsubscribe?.()
    this.#unsubscribe = null
    this.#disableExecutionImmediately()
    this.#options.scheduler.stop()
    const transition = this.#transitionTail.then(() => this.#options.hookServer.stop())
    this.#transitionTail = transition.catch((error) => {
      this.#options.onError?.(error)
    })
  }
}
