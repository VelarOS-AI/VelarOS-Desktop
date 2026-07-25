import type { VelarHookHttpEndpoint } from '@velaros-ai/core/types'

import type { CloudSessionAccess } from './CloudSessionAccess'

const CloudSessionEndedReason = 'VelarOS 登录状态已失效。'

interface AuthenticatedRuntimeScheduler {
  start(): void
  pause(reason?: string): void
  stop(): void
}

interface AuthenticatedRuntimeHookServer {
  start(): Promise<VelarHookHttpEndpoint>
  revokeAuthenticatedConnections(): void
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
  readonly onSessionLocked?: () => void | Promise<void>
  readonly onError?: (error: unknown) => void
}

/** 让可执行 agent 的主进程资源严格跟随已验证 Cloud 会话启停。 */
export class CloudAuthenticatedRuntimeController {
  readonly #options: CloudAuthenticatedRuntimeControllerOptions
  #disposed = false
  #started = false
  #hookEndpoint: VelarHookHttpEndpoint | null = null
  #transitionTail: Promise<void> = Promise.resolve()
  #unsubscribe: (() => void) | null = null

  public constructor(options: CloudAuthenticatedRuntimeControllerOptions) {
    this.#options = options
  }

  public async start(): Promise<void> {
    if (!this.#started) {
      this.#started = true
      this.#unsubscribe = this.#options.access.subscribe((authenticated) =>
        this.#scheduleTransition(authenticated)
      )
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

  #scheduleTransition(authenticated: boolean): Promise<void> {
    const sessionLock = authenticated ? Promise.resolve() : this.#disableExecutionImmediately()
    const transition = this.#transitionTail.then(async () => {
      await sessionLock
      const endpoint = await this.#ensureHookIngress()
      if (!endpoint) return
      if (authenticated) {
        if (this.#disposed || !this.#options.access.authenticated) return
        this.#options.scheduler.start()
        return
      }
      // 保留锁定的 localhost 入口，供外部调用方收到明确登录提示；旧连接立即吊销。
      this.#options.hookServer.revokeAuthenticatedConnections()
    })
    this.#transitionTail = transition.catch((error) => {
      this.#options.onError?.(error)
    })
    return this.#transitionTail
  }

  #disableExecutionImmediately(): Promise<void> {
    this.#options.hookServer.revokeAuthenticatedConnections()
    this.#options.scheduler.pause(CloudSessionEndedReason)
    this.#options.execution.abortAllActive(CloudSessionEndedReason)
    try {
      return Promise.resolve(this.#options.onSessionLocked?.()).catch((error) => {
        this.#options.onError?.(error)
      })
    } catch (error) {
      // arch-guard:silent-catch-ok 错误已经 onError 回调上报宿主
      this.#options.onError?.(error)
      return Promise.resolve()
    }
  }

  async #ensureHookIngress(): Promise<VelarHookHttpEndpoint | null> {
    if (this.#hookEndpoint) return this.#hookEndpoint
    if (this.#disposed) return null

    const endpoint = await this.#options.hookServer.start()
    if (this.#disposed) {
      await this.#options.hookServer.stop()
      return null
    }
    this.#hookEndpoint = endpoint
    this.#options.onHookEndpointChanged?.(endpoint)
    return endpoint
  }

  #beginDispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#unsubscribe?.()
    this.#unsubscribe = null
    const sessionLock = this.#disableExecutionImmediately()
    this.#options.scheduler.stop()
    this.#hookEndpoint = null
    this.#options.onHookEndpointChanged?.(null)
    const transition = this.#transitionTail.then(async () => {
      await sessionLock
      await this.#options.hookServer.stop()
    })
    this.#transitionTail = transition.catch((error) => {
      this.#options.onError?.(error)
    })
  }
}
