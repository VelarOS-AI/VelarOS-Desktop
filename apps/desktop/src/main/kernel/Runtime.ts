import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type CapabilityRequireItem,
  type CapabilitySession,
  createDefaultKernelDaemonPaths,
  type KernelClient,
  type KernelClientEventHandler,
  type KernelDaemonEndpointDescriptor,
  type KernelDaemonPaths,
  type KernelEventSubscription,
  KernelLauncher,
  type KernelLaunchResult,
  KernelProtocolVersion,
} from '@velaros-ai/kernel-client'

import { kernelEntryPointExists } from '../storage/kernel/KernelEntryPointProbe'

export type { DesktopAgentCapabilityHooks } from './AgentCapabilityRuntime'
export {
  AgentExecutionEventType,
  createDesktopAgentExecutionScope,
  DesktopAgentCapabilityRuntime,
  DesktopWorkspaceScopeOwner,
  OrderedKernelEventPublisher,
} from './AgentCapabilityRuntime'
export {
  createAgentHostBridgeHandler,
  createBrowserHostBridgeHandler,
  createModelHostBridgeHandler,
  defaultDesktopHostBridgeSocketPath,
  DesktopHostBridgeServer,
  type HostBridgeCapabilityHandler,
} from './HostBridge'

const DesktopKernelVersion = '0.3.0'
/**
 * Desktop 自报的 Agent capability API 版本（对 mod manifest 的 `engines.agent`）。
 *
 * 领域轴的兼容判定用它，与 Kernel module API 轴（{@link DesktopKernelVersion}）分开演进。
 */
const DesktopAgentCapabilityApiVersion = '1.0.0'
const log = Log.tag('DesktopKernelRuntime')

interface CreateDesktopKernelRuntimeOptions {
  readonly daemonPaths?: KernelDaemonPaths
  readonly kernelEntryPoint?: string
  readonly packagesRoot?: string
  readonly workspaceRoot?: string
  /** HostBridge Unix socket path — Kernel sidecar packs connect here. */
  readonly hostBridgeEndpoint?: string
}

export interface DesktopCapabilityCallInput {
  readonly capabilityId: string
  readonly operation: string
  readonly input: unknown
  readonly scope?: unknown
  readonly signal?: AbortSignal
  readonly callId?: string
}

function defaultKernelEntryPoint(): string {
  const configured = process.env.VELAROS_KERNEL_ENTRY
  if (configured !== undefined && configured.trim().length > 0) return configured
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '../../../../../../VelarOS-Kernel/dist/main.js')
}

function defaultPackagesRoot(): string {
  const configured = process.env.VELAROS_PACKAGES_ROOT?.trim()
  if (configured !== undefined && configured.length > 0) return configured
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '../../../../../../')
}

class DesktopKernelRuntime {
  private readonly paths: KernelDaemonPaths
  private readonly entryPoint: string
  private readonly packagesRoot: string
  private readonly workspaceRoot?: string
  private hostBridgeEndpoint?: string
  private launcher?: KernelLauncher
  private connection?: KernelLaunchResult
  private capabilitySession?: CapabilitySession
  private readonly boundCapabilityIds = new Set<string>()
  private disposePromise?: Promise<void>

  public constructor(options: CreateDesktopKernelRuntimeOptions = {}) {
    this.paths = options.daemonPaths ?? createDefaultKernelDaemonPaths()
    this.entryPoint = options.kernelEntryPoint ?? defaultKernelEntryPoint()
    this.packagesRoot = options.packagesRoot ?? defaultPackagesRoot()
    this.workspaceRoot = options.workspaceRoot
    this.hostBridgeEndpoint = options.hostBridgeEndpoint
  }

  public setHostBridgeEndpoint(path: string): void {
    this.hostBridgeEndpoint = path
  }

  /** Kernel module API 版本；mod manifest 的 `engines.velaros` 对它判定兼容。 */
  public get version(): string {
    return DesktopKernelVersion
  }

  /** 该能力是否已在当前 capability session 里绑定；未绑定的调用方应走本进程回退路径。 */
  public hasCapability(capabilityId: string): boolean {
    return this.boundCapabilityIds.has(capabilityId)
  }

  public get client(): KernelClient {
    if (this.connection === undefined) {
      throw new AppError('INVARIANT', 'Desktop Kernel runtime has not started')
    }
    return this.connection.client
  }

  public async start(): Promise<KernelDaemonEndpointDescriptor> {
    if (this.connection !== undefined) return this.connection.descriptor

    if (!kernelEntryPointExists(this.entryPoint)) {
      log.warn('kernel.entry_missing', {
        entryPoint: this.entryPoint,
        hint: 'Build VelarOS-Kernel (`bun run build`) or set VELAROS_KERNEL_ENTRY',
      })
    }

    this.launcher = new KernelLauncher({
      paths: this.paths,
      resolver: {
        resolveActiveVersion: async () => ({
          version: DesktopKernelVersion,
          entryPoint: this.entryPoint,
          env: {
            VELAROS_KERNEL_VERSION: DesktopKernelVersion,
            VELAROS_PACKAGES_ROOT: this.packagesRoot,
            VELAROS_KERNEL_AUTO_SYSTEM_PACKS: '1',
            ...(this.hostBridgeEndpoint === undefined
              ? {}
              : { VELAROS_HOST_BRIDGE_ENDPOINT: this.hostBridgeEndpoint }),
            ...(this.workspaceRoot === undefined
              ? {}
              : { VELAROS_WORKSPACE_ROOT: this.workspaceRoot }),
          },
        }),
      },
    })
    this.connection = await this.launcher.ensureRunning()
    await this.capabilitySession?.dispose().catch(() => undefined)
    this.capabilitySession = undefined
    await this.launcher.verifyHealthy(this.connection)
    await this.bindAvailableCapabilities().catch((error) => {
      log.warn('kernel.capability_session_deferred', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
    return this.connection.descriptor
  }

  public async bindAvailableCapabilities(): Promise<CapabilitySession | undefined> {
    const handshake = await this.client.handshake()
    const requires: CapabilityRequireItem[] = handshake.modules.flatMap(
      (module) =>
        module.provides.map((capability) => ({
          capabilityId: capability.id,
          operations: null,
          scope: null,
        })),
    )
    if (requires.length === 0) return undefined
    return this.openCapabilitySession(requires)
  }

  public async openCapabilitySession(
    requires: readonly CapabilityRequireItem[],
  ): Promise<CapabilitySession> {
    if (this.capabilitySession !== undefined) {
      await this.capabilitySession.dispose().catch(() => undefined)
      this.capabilitySession = undefined
      this.boundCapabilityIds.clear()
    }
    this.capabilitySession = await this.client.openCapabilitySession({ requires })
    for (const item of requires) this.boundCapabilityIds.add(item.capabilityId)
    return this.capabilitySession
  }

  public getCapabilitySession(): CapabilitySession | undefined {
    return this.capabilitySession
  }

  public async ensureCapabilitySession(): Promise<CapabilitySession> {
    if (this.capabilitySession !== undefined) return this.capabilitySession
    const session = await this.bindAvailableCapabilities()
    if (session === undefined) {
      throw new AppError('NOT_FOUND', 'No Kernel capabilities are available to bind')
    }
    return session
  }

  public async callCapability(input: DesktopCapabilityCallInput): Promise<unknown> {
    const session = await this.ensureCapabilitySession()
    const response = await session.call(
      {
        protocolVersion: KernelProtocolVersion,
        callId: input.callId ?? `desktop-${Date.now().toString(36)}-${randomUUID()}`,
        capabilityId: input.capabilityId,
        operation: input.operation,
        scope: (input.scope ?? null) as never,
        input: input.input,
      },
      input.signal,
    )
    if (response.status === 'error') {
      throw new AppError(response.error.code, response.error.message, undefined, {
        retryable: response.error.retryable,
        details: response.error.details,
      })
    }
    return response.output
  }

  public subscribeEvent(
    eventType: string,
    handler: KernelClientEventHandler,
  ): Promise<KernelEventSubscription> {
    return this.client.subscribe(eventType, handler)
  }

  public getDescriptor(): KernelDaemonEndpointDescriptor | undefined {
    return this.connection?.descriptor
  }

  public dispose(): Promise<void> {
    this.disposePromise ??= this.disposeOnce()
    return this.disposePromise
  }

  private async disposeOnce(): Promise<void> {
    const session = this.capabilitySession
    this.capabilitySession = undefined
    this.boundCapabilityIds.clear()
    await session?.dispose().catch(() => undefined)
    const connection = this.connection
    this.connection = undefined
    await Promise.resolve(connection?.client.dispose()).catch(() => undefined)
    const launcher = this.launcher
    this.launcher = undefined
    if (connection?.started) await launcher?.stop().catch(() => undefined)
    await launcher?.dispose().catch(() => undefined)
  }
}

export { DesktopAgentCapabilityApiVersion, DesktopKernelRuntime, DesktopKernelVersion }
