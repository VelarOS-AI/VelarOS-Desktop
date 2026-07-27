import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Log } from '@velaros-ai/core'
import {
  createDefaultKernelDaemonPaths,
  type KernelClient,
  type KernelDaemonEndpointDescriptor,
  type KernelDaemonPaths,
  KernelLauncher,
  type KernelLaunchResult,
} from '@velaros-ai/kernel-client'

export {
  AgentExecutionEventType,
  createDesktopAgentExecutionScope,
  DesktopAgentCapabilityRuntime,
  DesktopWorkspaceScopeOwner,
  OrderedKernelEventPublisher,
} from './AgentCapabilityRuntime'

const DesktopKernelVersion = '0.3.0'

interface CreateDesktopKernelRuntimeOptions {
  readonly daemonPaths?: KernelDaemonPaths
  /** Absolute path to the Kernel process entry (`dist/main.js`). */
  readonly kernelEntryPoint?: string
}

function defaultKernelEntryPoint(): string {
  const configured = process.env.VELAROS_KERNEL_ENTRY
  if (configured !== undefined && configured.trim().length > 0) return configured
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '../../../../../../VelarOS-Kernel/dist/main.js')
}

/**
 * Desktop access to the shared Kernel process.
 *
 * Discovers an existing daemon or starts one via {@link KernelLauncher}.
 * Does not embed Host / Service / Daemon — those stay inside the Kernel process.
 */
class DesktopKernelRuntime {
  private readonly paths: KernelDaemonPaths
  private readonly entryPoint: string
  private launcher?: KernelLauncher
  private connection?: KernelLaunchResult
  private disposePromise?: Promise<void>

  public constructor(options: CreateDesktopKernelRuntimeOptions = {}) {
    this.paths = options.daemonPaths ?? createDefaultKernelDaemonPaths()
    this.entryPoint = options.kernelEntryPoint ?? defaultKernelEntryPoint()
  }

  public get client(): KernelClient {
    if (this.connection === undefined) {
      throw new Error('Desktop Kernel runtime has not started')
    }
    return this.connection.client
  }

  public async start(): Promise<KernelDaemonEndpointDescriptor> {
    if (this.connection !== undefined) return this.connection.descriptor

    if (!existsSync(this.entryPoint)) {
      Log.warn('kernel.entry_missing', {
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
          env: { VELAROS_KERNEL_VERSION: DesktopKernelVersion },
        }),
      },
    })
    this.connection = await this.launcher.ensureRunning()
    await this.launcher.verifyHealthy(this.connection)
    return this.connection.descriptor
  }

  public getDescriptor(): KernelDaemonEndpointDescriptor | undefined {
    return this.connection?.descriptor
  }

  public dispose(): Promise<void> {
    this.disposePromise ??= this.disposeOnce()
    return this.disposePromise
  }

  private async disposeOnce(): Promise<void> {
    const connection = this.connection
    this.connection = undefined
    await connection?.client.dispose().catch(() => undefined)
    const launcher = this.launcher
    this.launcher = undefined
    if (connection?.started) await launcher?.stop().catch(() => undefined)
    await launcher?.dispose().catch(() => undefined)
  }
}

export { DesktopKernelRuntime }
