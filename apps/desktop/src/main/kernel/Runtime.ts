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

/**
 * Kernel 入口只认显式配置：`VELAROS_KERNEL_ENTRY` 或组装期注入。
 * 不做 sibling 仓兜底（check:sibling-sources 边界）；缺席时 start() 抛可读错误,
 * 上层按「共享 Kernel 不可用」降级(本进程 Solo 回退,聊天不受影响)。
 * 打包版经 kernel-updater 托管安装解析入口,属 kernel 迁移批接线。
 */
function defaultKernelEntryPoint(): string | undefined {
  const configured = process.env.VELAROS_KERNEL_ENTRY
  if (configured !== undefined && configured.trim().length > 0) return configured
  return undefined
}

/**
 * `VELAROS_PACKAGES_ROOT` 的兜底与 {@link defaultKernelEntryPoint} 刻意不同形：那边已经
 * 去掉 sibling 猜测（缺席即 undefined、可读降级），这边**保留**猜测，原因是侦察过 sibling
 * 仓 VelarOS-Kernel 的消费面，结论是"缺席不安全"，不是"忘了改"：
 *
 * - 这个 env 只有一个消费者：`packs/pack-resolve.mjs` 的 `resolvePackagesRoot()`，被
 *   `workspace.entry.mjs`（system pack `system.workspace`，**非 optional**，默认恒
 *   enabled）以及 computer/system-tools（optional）用来定位 `VelarOS-Capabilities/packages/*
 *   /dist` 的 sibling dist。
 * - 它自己的兜底在该 env 缺席时算的是 `resolve(dirname(entryFileUrl), '..')`——从
 *   `VelarOS-Kernel/packs/` 只上一级，落在 `VelarOS-Kernel` 仓根，比真正需要的
 *   WebstormProjects 少一级（与该函数注释「parent of Kernel package」自相矛盾），于是
 *   `importSibling()` 找不到 `VelarOS-Kernel/VelarOS-Capabilities/...`（少一层 `..`）而 ENOENT。
 * - `workspace.entry.mjs` 的 `importSibling()` 是模块顶层 await，失败即整个 entry 模块加载
 *   失败；`KernelModLoader.loadEnabled()`（`src/daemon/mod-loader.ts`）逐 pack `await
 *   loadPackModule()` 没有 try/catch，一个必装 pack 炸就直接冒穿 `bootKernelDaemon()`；
 *   `main.ts` 顶层 `await bootKernelDaemon(...)` 也没兜，等于**整个 Kernel 进程启动崩溃**——
 *   不是「只影响 pack 发现」的优雅降级，波及面比 Desktop 这边「Kernel 不可达」的既有降级
 *   语义严重得多（不是少一个 pack，是整个共享 Kernel 直接不起来）。
 *
 * 因此这里暂不比照 kernel entry point 改 env-only：Kernel 自身兜底修好之前（把
 * `resolvePackagesRoot()` 的兜底再上一级，或者让 `loadEnabled()` 对必装 pack 的导入失败
 * 逐 pack 兜底降级而不是让整个 daemon 陪葬）,Desktop 撤掉这份猜测 = 把「没配置」从静默正确
 * 变成硬崩溃。真正的修法在 VelarOS-Kernel 那侧，本仓改不了、也不该在这里绕过去猜别的路径。
 */
function defaultPackagesRoot(): string {
  const configured = process.env.VELAROS_PACKAGES_ROOT?.trim()
  if (configured !== undefined && configured.length > 0) return configured
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '../../../../../../')
}

class DesktopKernelRuntime {
  private readonly paths: KernelDaemonPaths
  private readonly entryPoint: string | undefined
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

    if (this.entryPoint === undefined) {
      log.warn('kernel.entry_not_configured', {
        hint: 'Set VELAROS_KERNEL_ENTRY to a Kernel runtime entry (e.g. an installed dist/main.js); Desktop degrades to in-process execution until configured.',
      })
      throw new AppError(
        'NOT_FOUND',
        'Desktop Kernel entry point is not configured (set VELAROS_KERNEL_ENTRY)',
      )
    }
    const entryPoint = this.entryPoint
    if (!kernelEntryPointExists(entryPoint)) {
      log.warn('kernel.entry_missing', {
        entryPoint,
        hint: 'Build the Kernel runtime at that path or update VELAROS_KERNEL_ENTRY',
      })
    }

    this.launcher = new KernelLauncher({
      paths: this.paths,
      resolver: {
        resolveActiveVersion: async () => ({
          version: DesktopKernelVersion,
          entryPoint,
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
