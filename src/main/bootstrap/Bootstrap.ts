import { app } from 'electron'

import { env } from '../EnvSchema'
import {
  ChatStorageMigrationCoordinator,
  parseStorageMigrationTrustedKeys,
} from '../storage/migrations/ChatStorageMigrationCoordinator'

import { MainComposition } from './Composition'
import { MainProcessEnvironment } from './ProcessEnvironment'
import { MainProcessLifecycle } from './ProcessLifecycle'
import { MainServices } from './Services'
import { MainWindowManager } from './WindowManager'

const APP_DISPLAY_NAME = 'VelarOS Desktop'

/**
 * Electron 主进程启动编排器。
 *
 * 只串联主链路：环境准备 → 生命周期绑定 → 服务装配 → 创建主窗口。
 * 具体实现分别由 {@link MainProcessEnvironment}、{@link MainProcessLifecycle}、
 * {@link MainWindowManager} 承担。
 */
class MainBootstrap {
  private readonly log = Log.tag('Main')
  private readonly environment = new MainProcessEnvironment({ appDisplayName: APP_DISPLAY_NAME })
  /** 主进程服务聚合器；ready 后创建，退出时统一 dispose。 */
  private mainProcessServices: Nullable<MainServices> = null
  /** 桌面窗口管理器；负责 BrowserWindow 生命周期与窗口相关 IPC。 */
  private readonly windowManager = new MainWindowManager({
    onMainWindowClosed: () => this.mainProcessServices?.disposeBrowserSessions(),
  })
  private readonly lifecycle = new MainProcessLifecycle({
    log: this.log,
    disposeResources: async () => {
      await this.mainProcessServices?.disposeAsync()
    },
  })
  /** 防止 start() 被重复调用导致 IPC handler / window 重复注册。 */
  private hasStarted = false

  /**
   * 启动主流程。
   *
   * 注意：Electron app ready 之前只能做路径和进程事件绑定；
   * 需要 Electron session/window 的工作必须放在 app.whenReady() 之后。
   */
  public async start(): Promise<void> {
    if (this.hasStarted) return

    this.hasStarted = true
    this.environment.prepareBeforeReady()
    this.lifecycle.bind()

    try {
      await app.whenReady()
      this.environment.prepareAfterReady({
        applyDockIcon: () => this.windowManager.applyDockIcon(),
      })
      this.windowManager.registerAppHandlers()
      this.windowManager.registerIpcHandlers()
      await this.ensureChatStorageReady()
      // TODO[主链路-02]: Electron ready 后进入后端正式入口；这里会创建 ExecutionRuntime/AgentRunner，并注册 chat:send 等 IPC handler。
      await this.initializeMainServices()
      await this.windowManager.createMainWindow()
    } catch (error) {
      this.log.caught('main bootstrap failed', error)
      await this.lifecycle.shutdown(1)
    }
  }

  private async ensureChatStorageReady(): Promise<void> {
    const coordinator = new ChatStorageMigrationCoordinator({
      appVersion: app.getVersion(),
      cloudBaseUrl: env.VELAROS_CLOUD_URL,
      trustedPublicKeys: parseStorageMigrationTrustedKeys(
        env.VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON
      ),
    })
    const inspection = await coordinator.inspect()
    if (inspection.kind === 'ready') return

    await this.windowManager.showStorageMigrationLoadingWindow()
    try {
      const result = await coordinator.migrate((progress) => {
        this.windowManager.updateStorageMigrationProgress(progress.percent)
      })
      if (result.status === 'degraded') {
        this.log.warn(
          'chat storage migration degraded; unavailable session shells installed',
          result
        )
      } else {
        this.log.info('chat storage migration completed', result)
      }
    } finally {
      this.windowManager.closeStorageMigrationLoadingWindow()
    }
  }

  /** 创建 ServiceBundle，预热知识/记忆/工具，再注册各模块 IPC。 */
  private async initializeMainServices(): Promise<void> {
    const services = new MainServices(
      new MainComposition({
        openLightPath: this.windowManager.openLightPath,
        findWorkbenchWindowByRootPath: this.windowManager.findWorkbenchWindowByRootPath,
        openWorkbenchWindowForRoot: this.windowManager.openWorkbenchWindowForRoot,
        showCrewBrowserPreviewWindow: this.windowManager.showCrewBrowserPreviewWindow,
      })
    )
    this.mainProcessServices = services

    // TODO[主链路-03]: warmup 准备工具/知识/记忆，registerHandlers 将 renderer 的聊天请求接到主进程执行链路。
    await services.warmup()
    services.registerHandlers()
  }
}

export { MainBootstrap }
