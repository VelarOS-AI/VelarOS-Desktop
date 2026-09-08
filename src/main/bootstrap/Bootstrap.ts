import { Log } from '@velaros-ai/core'
import { createModelRuntimeComposition, type ModelRuntimeComposition } from '@velaros-ai/model/node'
import { app, dialog } from 'electron'

import { dataRootLock } from '../storage/core/DataRootLock'
import { dataRootSchemaGuard } from '../storage/core/DataRootSchemaGuard'

import { resolveAppDisplayName } from './ApplicationIdentity'
import { MainComposition } from './Composition'
import { MainProcessEnvironment } from './ProcessEnvironment'
import { MainProcessLifecycle } from './ProcessLifecycle'
import { MainServices } from './Services'
import { SingleInstanceGuard } from './SingleInstanceGuard'
import { buildDataRootLockedDialog, buildSchemaGenerationBlockedDialog } from './StartupDialogCopy'
import { MainWindowManager } from './WindowManager'

const APP_DISPLAY_NAME = resolveAppDisplayName(app.isPackaged)

/**
 * Electron 主进程启动编排器。
 *
 * 只串联主链路：环境准备 → 生命周期绑定 → 服务装配 → 创建主窗口。
 * 具体实现分别由 {@link MainProcessEnvironment}、{@link MainProcessLifecycle}、
 * {@link MainWindowManager} 承担。
 */
class MainBootstrap {
  private readonly log = Log.tag('Main')
  /** Desktop 进程唯一的模型运行时组合；所有下游只借用此实例，不自行发现全局 registry。 */
  private readonly modelRuntime: ModelRuntimeComposition = createModelRuntimeComposition()
  private readonly environment = new MainProcessEnvironment({
    appDisplayName: APP_DISPLAY_NAME,
    providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
  })
  /** 主进程服务聚合器；ready 后创建，退出时统一 dispose。 */
  private mainProcessServices: Nullable<MainServices> = null
  /** 桌面窗口管理器；负责 BrowserWindow 生命周期与窗口相关 IPC。 */
  private readonly windowManager = new MainWindowManager({
    isShuttingDown: () => this.lifecycle.isShuttingDown,
    onMainWindowClosed: () => this.mainProcessServices?.disposeBrowserSessions(),
  })
  /** 单实例锁：拦同一 app 双开；二次启动把已存在主窗口前置。 */
  private readonly singleInstanceGuard = new SingleInstanceGuard({
    onSecondInstance: () => {
      void this.windowManager.focusMainWindow()
    },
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

    // 单实例锁：同一 app 只允许一个实例。拿不到锁=已有实例在跑，前置其窗口的动作由主实例
    // 通过 second-instance 完成，本进程直接退出，不做任何数据初始化。
    if (!this.singleInstanceGuard.acquire()) {
      app.quit()
      return
    }

    this.environment.prepareBeforeReady()

    // 数据根锁：防止任何进程并发写同一数据目录（vela.sqlite / folders.json / 迁移器均无并发
    // 保护）。须在触碰任何数据（服务装配、DB 打开）之前拿到；被活进程占用则弹原生对话框后退出。
    const lockAcquisition = dataRootLock.acquire()
    if (!lockAcquisition.acquired) {
      const { heldBy } = lockAcquisition
      // 主窗口尚未存在 → renderer i18n 用不上，文案由主进程双语表按系统 locale 出。
      const copy = buildDataRootLockedDialog(heldBy)
      dialog.showErrorBox(copy.title, copy.detail)
      app.exit(1)
      return
    }
    // 保持数据根所有权直到 renderer beforeunload 的最后一次写入结束，再在进程退出时释放。
    app.on('will-quit', () => dataRootLock.release())
    process.once('exit', () => dataRootLock.release())

    // 数据根 schema 代际门：持锁后、触碰任何数据前评估。根代际高于本进程（或标记损坏）
    // → 拒写并弹原生对话框退出，防旧版本进程打碎更新版本写下的数据格式。
    const schemaAssessment = dataRootSchemaGuard.evaluate()
    if (schemaAssessment.blocked) {
      const copy = buildSchemaGenerationBlockedDialog(schemaAssessment)
      dialog.showErrorBox(copy.title, copy.detail)
      app.exit(1)
      return
    }

    this.lifecycle.bind()

    try {
      await app.whenReady()
      if (this.lifecycle.isShuttingDown) return
      this.environment.prepareAfterReady({
        applyDockIcon: () => this.windowManager.applyDockIcon(),
      })
      this.windowManager.registerAppHandlers()
      this.windowManager.registerIpcHandlers()
      // TODO[主链路-02]: Electron ready 后进入后端正式入口；这里会创建 ExecutionRuntime/AgentRunner，并注册 chat:send 等 IPC handler。
      await this.initializeMainServices()
      if (this.lifecycle.isShuttingDown) return
      // 迁移在 warmup 内首开 DB 时已同步跑完：落定/升级数据根代际标记（fresh 初始化、旧代际升级）。
      dataRootSchemaGuard.commit()
      await this.windowManager.createMainWindow()
    } catch (error) {
      this.log.caught('main bootstrap failed', error)
      await this.lifecycle.shutdown(1)
    }
  }

  /** 创建 ServiceBundle，预热知识/记忆/工具，再注册各模块 IPC。 */
  private async initializeMainServices(): Promise<void> {
    const services = new MainServices(
      new MainComposition(this.modelRuntime, {
        focusMainWindowAtPagePath: this.windowManager.focusMainWindowAtPagePath,
        showBrowserPreviewWindow: this.windowManager.showBrowserPreviewWindow,
      })
    )
    this.mainProcessServices = services

    // TODO[主链路-03]: warmup 准备工具/知识/记忆，registerHandlers 将 renderer 的聊天请求接到主进程执行链路。
    await services.warmup()
    services.registerHandlers()
  }
}

export { MainBootstrap }
