import { Log } from '@velaros-ai/core'
import {
  createModelRuntimeComposition,
  type ModelRuntimeComposition,
} from '@velaros-ai/model/node'
import { app, dialog } from 'electron'

import { dataRootLock } from '../storage/core/DataRootLock'
import { dataRootSchemaGuard } from '../storage/core/DataRootSchemaGuard'

import { resolveAppDisplayName } from './ApplicationIdentity'
import { MainComposition } from './Composition'
import { MainProcessEnvironment } from './ProcessEnvironment'
import { MainProcessLifecycle } from './ProcessLifecycle'
import { MainServices } from './Services'
import { SingleInstanceGuard } from './SingleInstanceGuard'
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
      dataRootLock.release()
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
      dialog.showErrorBox(
        '数据目录已被占用',
        [
          '另一个 VelarOS 进程正在使用同一数据目录，为避免数据损坏，本次启动已取消。',
          '',
          `占用进程 PID：${heldBy.pid}`,
          `版本：${heldBy.version}`,
          `启动时间：${heldBy.startedAt}`,
        ].join('\n')
      )
      app.exit(1)
      return
    }
    // 尽力释放锁：graceful 退出走 lifecycle.disposeResources；will-quit 与硬退出兜底。
    app.on('will-quit', () => dataRootLock.release())
    process.once('exit', () => dataRootLock.release())

    // 数据根 schema 代际门：持锁后、触碰任何数据前评估。根代际高于本进程（或标记损坏）
    // → 拒写并弹原生对话框退出，防旧版本进程打碎更新版本写下的数据格式。
    const schemaAssessment = dataRootSchemaGuard.evaluate()
    if (schemaAssessment.blocked) {
      const detail =
        schemaAssessment.reason === 'ahead'
          ? [
              '此数据目录由更新版本的 VelarOS 写入，当前版本无法安全读写，已取消启动以防数据损坏。',
              '',
              `数据格式代际：${schemaAssessment.rootGeneration}`,
              `本版本支持代际：${schemaAssessment.supportedGeneration}`,
              `写入方版本：${schemaAssessment.writerVersion}`,
              '',
              '请升级到最新版本的 VelarOS，或改用其他数据目录（VELAROS_DATA_ROOT / --data-root）。',
            ]
          : [
              '数据目录的格式标记文件已损坏，无法确认数据格式版本，已取消启动以防数据损坏。',
              '',
              '请升级到最新版本的 VelarOS，或改用其他数据目录（VELAROS_DATA_ROOT / --data-root）。',
            ]
      dialog.showErrorBox('数据格式版本不兼容', detail.join('\n'))
      app.exit(1)
      return
    }

    this.lifecycle.bind()

    try {
      await app.whenReady()
      this.environment.prepareAfterReady({
        applyDockIcon: () => this.windowManager.applyDockIcon(),
      })
      this.windowManager.registerAppHandlers()
      this.windowManager.registerIpcHandlers()
      // TODO[主链路-02]: Electron ready 后进入后端正式入口；这里会创建 ExecutionRuntime/AgentRunner，并注册 chat:send 等 IPC handler。
      await this.initializeMainServices()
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
      new MainComposition(
        this.modelRuntime,
        {
          focusMainWindowAtPagePath: this.windowManager.focusMainWindowAtPagePath,
          openPetWindow: this.windowManager.openPetWindow,
          closePetWindow: this.windowManager.closePetWindow,
          isPetWindowEnabled: this.windowManager.isPetWindowEnabled,
          setPetModActive: this.windowManager.setPetModActive,
          sendPetChatReply: this.windowManager.sendPetChatReply,
          showBrowserPreviewWindow: this.windowManager.showBrowserPreviewWindow,
        }
      )
    )
    this.mainProcessServices = services

    // TODO[主链路-03]: warmup 准备工具/知识/记忆，registerHandlers 将 renderer 的聊天请求接到主进程执行链路。
    await services.warmup()
    services.registerHandlers()
  }
}

export { MainBootstrap }
