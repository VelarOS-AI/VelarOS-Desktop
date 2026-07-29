import { Log } from '@velaros-ai/core'
import type { CapabilityToken, KernelModuleDefinition } from '@velaros-ai/core/kernel/abi'
import { KernelModuleHost, type KernelModuleSnapshot } from '@velaros-ai/core/kernel/host'

const DesktopKernelVersion = '0.3.0'
/**
 * Desktop 自报的 Agent capability API 版本（对 mod manifest 的 `engines.agent`）。
 *
 * 领域轴的兼容判定用它，与 Kernel module API 轴（{@link DesktopKernelVersion}）分开演进。
 */
const DesktopAgentCapabilityApiVersion = '1.0.0'
/** module ABI 轴：manifest 的 `apiVersion` 必须与之相等才准注册。 */
const DesktopKernelModuleApiVersion = 1
const log = Log.tag('DesktopKernelRuntime')

/**
 * Desktop 的进程内 Kernel。
 *
 * kernel-contract §15.1 原则一（库优先，进程可选）+ §15.2 层间铁律：完整宿主**进程内装栈**，
 * 不经 kernel-client、不拉 daemon 进程、不架 HostBridge。本类是 Kernel 库
 * （`@velaros-ai/core/kernel` 的 module host）在 Desktop 侧的门面：
 * 组装期 {@link registerModule} 把能力模块注册进来，`warmup` 期 {@link start} 一次性
 * activate + ready，之后能力经服务注册表进程内直取。
 *
 * 能力模块起不来不 brick 启动：{@link start} 吞掉失败并留可读日志，
 * {@link hasCapability} 随之为假，装配链照常走（能力缺席只影响需要它的 mod）。
 */
class DesktopKernelRuntime {
  private readonly host = new KernelModuleHost({
    apiVersion: DesktopKernelModuleApiVersion,
  })
  private startPromise?: Promise<void>
  private disposePromise?: Promise<void>
  private started = false

  /** Kernel module API 版本；mod manifest 的 `engines.velaros` 对它判定兼容。 */
  public get version(): string {
    return DesktopKernelVersion
  }

  /** 注册一个能力模块；必须在 {@link start} 之前调用（host 只从 registered 态启动）。 */
  public registerModule(definition: KernelModuleDefinition): void {
    this.host.registerModule(definition)
  }

  public async start(): Promise<void> {
    this.startPromise ??= this.startOnce()
    return this.startPromise
  }

  /** 该能力当前是否有活跃提供者；进程内注册表查询，无远端往返。 */
  public hasCapability(capabilityId: string): boolean {
    return this.listModules().some(
      (module) =>
        module.status === 'ready'
        && module.manifest.provides.some((capability) => capability.id === capabilityId)
    )
  }

  /** 取一个已注册能力的服务；未注册（或模块未起）时返回 undefined，调用方自行降级。 */
  public getCapability<TService extends object>(
    token: CapabilityToken<TService>
  ): TService | undefined {
    return this.host.getOptionalService(token)
  }

  public listModules(): readonly KernelModuleSnapshot[] {
    return this.started ? this.host.listModules() : []
  }

  public dispose(): Promise<void> {
    this.disposePromise ??= this.disposeOnce()
    return this.disposePromise
  }

  private async startOnce(): Promise<void> {
    try {
      await this.host.start()
      this.started = true
    } catch (error) {
      log.warn('kernel.module_host_start_failed', {
        error: error instanceof Error ? error.message : String(error),
        hint: 'Desktop continues without in-process Kernel capabilities; mods requiring them stay inactive.',
      })
    }
  }

  private async disposeOnce(): Promise<void> {
    this.started = false
    await this.host.dispose().catch((error) => {
      log.warn('kernel.module_host_dispose_failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
}

export { DesktopAgentCapabilityApiVersion, DesktopKernelRuntime, DesktopKernelVersion }
