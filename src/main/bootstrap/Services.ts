import { homedir, release } from 'node:os'

import { ScheduledTasksModId } from '@mods/scheduled-tasks'
import { configureAppRuntimeFacts } from '@velaros-ai/agent'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { app } from 'electron'

import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModMainCapabilities,
  createDesktopModMainKernelModules,
  createDesktopModMainServiceInitializers,
  type DesktopModMainServiceInitializers,
} from '../../mods/mainRegistry'
import { CloudAuthenticatedRuntimeController } from '../account/CloudAuthenticatedRuntimeController'
import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { velarHookBridgeReady } from '../hooks/VelarHookBridgeReady'
import type { IpcAdapter } from '../ipc/Base'
import { storagePathService } from '../storage/core/PathService'
import { shellEnvService } from '../storage/core/ShellEnv'

import { type MainComposition, type ServiceBundle } from './Composition'
import { createIpcAdapters } from './IpcAdapters'

const CloudSessionHeartbeatMs = 60_000
const InactiveScheduledTasksLifecycle = Object.freeze({
  start: (): void => undefined,
  pause: (): void => undefined,
  stop: (): void => undefined,
})

/**
 * 主进程服务生命周期管理器。
 *
 * 职责：
 *  1. 通过主进程组合根创建全部服务实例。
 *  2. 启动预热，包括工具、知识和记忆。
 *  3. 通过进程通信适配器层注册所有处理器。
 *  4. 释放资源。
 *
 * IPC 注册已从各 Service 迁移到 src/main/ipc/ 适配器层，
 * Service 层不再直接依赖 Electron ipcMain，可独立单测。
 */
class MainServices {
  private readonly log = Log.tag('MainServices')
  /** ServiceBundle 是主进程全部业务服务和可释放运行时资源的聚合。 */
  private readonly services: ServiceBundle
  /** IPC endpoint 实例需要复用，才能让 IpcEndpoint 的重复注册保护生效。 */
  private readonly ipcAdapters: IpcAdapter[]
  /** 官方 Mod 的 main.service 统一生命周期；空注册同样走这一个控制器。 */
  private readonly modMainServiceInitializers: DesktopModMainServiceInitializers
  /** Hook 入口常驻但锁定；只有 Cloud 实时验证通过后才启用调度、Hook 操作与 agent 执行。 */
  private readonly cloudAuthenticatedRuntime: CloudAuthenticatedRuntimeController
  private readonly cloudSessionHeartbeatTimers = new TimerScope({
    name: 'MainServices.cloudSessionHeartbeat',
  })
  private shellEnvironmentUnsubscribe: Nullable<() => void> = null
  private cloudUpdateUnsubscribe: Nullable<() => void> = null
  private cloudSessionHeartbeatRunning = false

  constructor(private readonly composition: MainComposition) {
    this.services = this.composition.createServiceBundle()
    this.modMainServiceInitializers = createDesktopModMainServiceInitializers({
      contributions: this.services.modMainContributions,
      services: this.services,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })
    const modModuleInput = {
      contributions: this.services.modMainContributions,
      services: this.services,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    }
    for (const module of [
      ...createDesktopModMainKernelModules(modModuleInput),
      ...createDesktopModMainCapabilities(modModuleInput),
    ])
      this.services.kernelRuntime.registerModule(module)
    this.ipcAdapters = createIpcAdapters(this.services)
    this.cloudAuthenticatedRuntime = new CloudAuthenticatedRuntimeController({
      access: cloudSessionAccess,
      scheduler: this.services.scheduledTaskService
        ? {
            start: () => {
              if (this.services.modService.isModActive(ScheduledTasksModId))
                this.services.scheduledTaskService?.start()
            },
            pause: (reason?: string) => this.services.scheduledTaskService?.pause(reason),
            stop: () => this.services.scheduledTaskService?.stop(),
          }
        : InactiveScheduledTasksLifecycle,
      hookServer: this.services.velarHookHttpServer,
      execution: this.services.executionService,
      onSessionLocked: () => {
        velarHookBridgeReady.reset()
        return this.stopAccountBoundInteractiveResources()
      },
      onError: (error) => this.log.warn('Cloud authenticated runtime transition failed', error),
    })
  }

  /** 登录失效后补充回收不属于 agent ExecutionService 的受管后台进程。 */
  private async stopAccountBoundInteractiveResources(): Promise<void> {
    const results = await Promise.allSettled([
      this.services.desktopSpaceService.terminateAllBackgroundTasks(),
    ])
    for (const result of results) {
      if (result.status === 'rejected') {
        this.log.warn('Failed to fully stop account-bound resources', result.reason)
      }
    }
  }

  private async configureRuntimeShellFacts(): Promise<void> {
    let shell = 'unavailable; inspect the execution environment before running commands'
    try {
      const resolved = await shellEnvService.getResolvedShell()
      shell = `${resolved.name} (${resolved.shellPath})`
    } catch (error) {
      this.log.warn('命令环境不可用，保留应用入口以便安装和修复', error)
    }
    configureAppRuntimeFacts({
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      osRelease: release(),
      shell,
      homeDir: homedir(),
      userDataRoot: storagePathService.getElectronUserDataDir(),
    })
  }

  /** 应用 ready 后的预热入口：注册内置工具并恢复知识/记忆索引。 */
  public async warmup(): Promise<void> {
    await this.modMainServiceInitializers.initialize()
    this.services.toolService.warmup()
    await this.configureRuntimeShellFacts()
    this.shellEnvironmentUnsubscribe = shellEnvService.subscribe(() => {
      void this.configureRuntimeShellFacts()
    })
    // Ring 0 授权账本先灌内存：判定路径是同步查表，灌入前一律未授权（fail-closed），
    // 因此必须早于 kernel start 与 mod 装载，否则启动早期的能力调用会多问用户一次。
    await this.services.modPermissionGrantStore.load()
    // 进程内 Kernel：能力模块 activate + ready（失败只降级，不 brick 启动）。
    await this.services.kernelRuntime.start()
    // 两级注册机第二级：本地 pack 清单 → Agent 领域 Loader。
    // 清单读不动或零 pack 时只装随包内置轴 mod，装配链照常起，绝不 brick 启动。
    await this.assembleMods()
    // 必须在创建主窗口前确认应用私有凭据目录可用，避免带着不可持久化的登录态运行。
    await this.services.cloudAccountService.ensureCredentialStorageAccess()
    // Hook localhost 入口常驻以返回清晰登录提示；调度和操作能力仍只在认证后恢复。
    await this.cloudAuthenticatedRuntime.start()
    this.cloudSessionHeartbeatTimers.every(CloudSessionHeartbeatMs, () => {
      void this.refreshCloudSession()
    })
    const initialCloudSessionRefresh = this.refreshCloudSession()
    this.cloudUpdateUnsubscribe = cloudSessionAccess.subscribe((authenticated) => {
      if (authenticated) this.services.desktopUpdateService.start()
    })
    void initialCloudSessionRefresh.finally(() => this.services.desktopUpdateService.start())
    await Promise.all([
      this.services.knowledgeService.warmup(),
      this.services.memoryService?.warmup(),
    ])
  }

  /** 装载 Agent 领域 mod；任何失败都降级为「只装内置轴」，不阻断启动。 */
  private async assembleMods(): Promise<void> {
    try {
      const overview = await this.services.modService.assemble()
      this.log.info('Mods assembled', {
        generation: overview.generation,
        activated: overview.mods.filter((mod) => mod.status !== 'rejected').length,
        rejected: overview.mods.filter((mod) => mod.status === 'rejected').length,
        degradedReason: overview.degradedReason,
      })
    } catch (error) {
      this.log.warn('Agent mod assembly failed; falling back to bundled axes only', error)
      await this.services.agentModRuntime
        .assembleDegraded(error instanceof Error ? error.message : String(error))
        .catch((fallbackError) => {
          this.log.warn('Bundled agent mod assembly failed', fallbackError)
        })
    }
    // ChatService 构造早于 Mod Loader 装配，只有走到这里才拿得到真实激活态。若引擎 Mod 没有
    // 激活，启动期必须再次收敛遗留 WAL/审批；已激活则保留可恢复会话。
    await this.services.chatService.reconcileEngineRuntimeAvailability()
  }

  /** 注册所有 ipcMain.handle；每个 Adapter 只负责协议入口，业务仍在 Service。 */
  public registerHandlers(): void {
    for (const adapter of this.ipcAdapters) {
      // TODO[主链路-06]: 逐个注册 IPC adapter；chat adapter 注册完成后，renderer 的 IpcChannel.Chat_Send 才能进入主链路。
      adapter.register()
    }
  }

  /** 窗口关闭时清理浏览器会话，会话级 browser/page 资源不能跨窗口残留。 */
  public disposeBrowserSessions(): void {
    this.services.executionRuntime.browserRuntime.closeAllSessions()
  }

  /** 应用退出时 flush 挂起写入、再释放所有长期资源。 */
  public async disposeAsync(): Promise<void> {
    this.cloudSessionHeartbeatTimers.dispose()
    await this.services.cloudAccountService.flushProductAnalytics()
    await this.services.desktopUpdateService.dispose()
    await this.cloudAuthenticatedRuntime.disposeAsync()
    await this.services.chatService.disposeEngineRuntime()
    this.services.externalAgentBridgeService.dispose()
    await this.services.chatService.flushPendingWrites()
    await this.services.executionService.disposeAsync()
    await this.services.toolService.disposeAsync()
    await this.modMainServiceInitializers.dispose()
    try {
      await this.services.kernelRuntime.dispose()
    } finally {
      this.services.kernelStateBackend.close()
    }
    this.dispose()
  }

  /** 应用退出时释放所有长期资源。 */
  public dispose(): void {
    this.shellEnvironmentUnsubscribe?.()
    this.shellEnvironmentUnsubscribe = null
    this.cloudUpdateUnsubscribe?.()
    this.cloudUpdateUnsubscribe = null
    this.cloudSessionHeartbeatTimers.dispose()
    void this.services.cloudAccountService.flushProductAnalytics()
    this.services.externalAgentBridgeService.dispose()
    this.cloudAuthenticatedRuntime.dispose()
    void this.modMainServiceInitializers.dispose().catch((error) => {
      this.log.warn('Failed to dispose Desktop Mod main services', error)
    })
    void this.services.kernelRuntime
      .dispose()
      .catch((error) => {
        this.log.warn('Failed to dispose Kernel runtime', error)
      })
      .finally(() => this.services.kernelStateBackend.close())
    this.services.executionRuntime.dispose()
    this.services.knowledgeService.close()
    this.services.memoryService?.close()
  }

  /** renderer 关闭后仍由 main 定时续期并核验账号，避免后台任务沿用过期登录态。 */
  private async refreshCloudSession(): Promise<void> {
    if (this.cloudSessionHeartbeatRunning) return
    this.cloudSessionHeartbeatRunning = true
    try {
      await this.services.cloudAccountService.getSnapshot()
    } catch (error) {
      if (!(
        error instanceof AppError &&
        (error.code === 'AUTH' ||
          error.code === 'DEVICE_REVOKED' ||
          error.code === 'SESSION_REPLACED')
      )) {
        this.log.warn('Cloud session heartbeat failed', error)
      }
    } finally {
      this.cloudSessionHeartbeatRunning = false
    }
  }
}

export { MainServices }
