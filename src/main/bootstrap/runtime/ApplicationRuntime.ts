import { app } from 'electron'

import { Log } from '@velaros-ai/core'
import { currentPlatform } from '@velaros-ai/core/platform'

/** 应用持有的服务集合，清理必须等待当前初始化和执行收尾。 */
export interface ApplicationServices {
  warmup(): Promise<void>
  registerHandlers(): void
  disposeAsync(): Promise<void>
}

/** 组合根提供宿主设施；应用模块只协调启动与退出顺序。 */
interface ApplicationOptions {
  /** 就绪前校验环境，固定应用名与数据路径。 */
  prepareBeforeReady(): void
  /** 就绪后配置日志、权限和运行环境。 */
  prepareAfterReady(): void
  /** 取得数据目录所有权并检查格式；拒绝时由宿主展示原因。 */
  acquireStorage(): boolean
  /** 服务迁移完成后确认数据格式。 */
  commitStorage(): void
  /** 数据检查与 Electron ready 之后创建唯一的服务所有者。 */
  createServices(): ApplicationServices
  /** 服务和数据就绪后注册窗口 IPC 与 app 激活事件。 */
  prepareWindows(): void
  /** 打开初始主窗口并等待 renderer 加载。 */
  openMainWindow(): Promise<void>
  /** 二次启动时唤起主窗口；应用协调器保证只在启动成功后调用。 */
  focusMainWindow(): Promise<void>
}

/** 主程序启动的真实回执；只有 ready 表示服务和主窗口均已就绪。 */
type ApplicationStartResult = 'ready' | 'secondary-instance' | 'blocked' | 'stopped' | 'failed'

/** Desktop 主程序的启动、窗口准入与退出控制。 */
export interface ApplicationApi {
  readonly isShuttingDown: boolean
  readonly canOpenWindows: boolean
  /** 重复调用等待同一轮真实启动结果。 */
  start(): Promise<ApplicationStartResult>
  /** 停止服务、刷新日志后退出；重复调用等待同一回执。 */
  shutdown(exitCode?: number): Promise<void>
}

class Application implements ApplicationApi {
  private readonly log = Log.tag('Application')
  private completion?: Promise<void>
  private readyToQuit = false
  private exitCode = 0
  private services?: ApplicationServices
  private startup?: Promise<ApplicationStartResult>
  private focusing?: Promise<void>
  private windowsEnabled = false

  public constructor(private readonly options: ApplicationOptions) {}

  public get isShuttingDown(): boolean {
    return Boolean(this.completion)
  }

  public get canOpenWindows(): boolean {
    return this.windowsEnabled && !this.isShuttingDown
  }

  public start(): Promise<ApplicationStartResult> {
    if (!this.startup) {
      const receipt = Promise.withResolvers<ApplicationStartResult>()
      this.startup = receipt.promise
      // 先登记回执，再同步执行 ready 前的设置；二次启动共同等待这一轮初始化。
      void this.startOnce().then(receipt.resolve, receipt.reject)
    }
    return this.startup
  }

  public shutdown(exitCode = 0): Promise<void> {
    if (exitCode !== 0) this.exitCode = exitCode
    this.completion ??= Promise.resolve().then(() => this.finishShutdown())
    return this.completion
  }

  private async startOnce(): Promise<ApplicationStartResult> {
    try {
      app.on('before-quit', this.handleBeforeQuit)
      app.on('window-all-closed', this.handleWindowAllClosed)
      process.once('SIGINT', this.handleTerminationSignal)
      process.once('SIGTERM', this.handleTerminationSignal)
      process.once('SIGHUP', this.handleTerminationSignal)
      if (this.isShuttingDown) return 'stopped'
      this.options.prepareBeforeReady()
      if (!app.requestSingleInstanceLock()) {
        await this.shutdown()
        return 'secondary-instance'
      }
      app.on('second-instance', this.handleSecondInstance)
      if (!this.options.acquireStorage()) {
        await this.shutdown(1)
        return 'blocked'
      }
      await app.whenReady()
      if (this.isShuttingDown) return 'stopped'
      this.options.prepareAfterReady()
      this.services = this.options.createServices()
      await this.services.warmup()
      if (this.isShuttingDown) return 'stopped'
      this.services.registerHandlers()
      this.options.commitStorage()
      this.windowsEnabled = true
      this.options.prepareWindows()
      await this.options.openMainWindow()
      return this.isShuttingDown ? 'stopped' : 'ready'
    } catch (error) {
      this.log.caught('application startup failed', error)
      await this.shutdown(1)
      return 'failed'
    }
  }

  private readonly handleSecondInstance = (): void => {
    if (this.isShuttingDown || this.focusing) return
    this.focusing = this.focusAfterStartup().finally(() => {
      this.focusing = undefined
    })
  }

  private async focusAfterStartup(): Promise<void> {
    try {
      if ((await this.startup) === 'ready' && !this.isShuttingDown)
        await this.options.focusMainWindow()
    } catch (error) {
      this.log.caught('application window focus failed', error)
    }
  }

  private async finishShutdown(): Promise<void> {
    try {
      await this.services?.disposeAsync()
    } catch (error) {
      this.log.caught('application resources dispose failed', error)
    }
    try {
      await Log.dispose()
    } catch (error) {
      this.log.caught('application logs dispose failed', error)
    } finally {
      this.readyToQuit = true
      // 正常退出允许 renderer 完成 beforeunload 和存储刷盘，随后才释放数据目录锁。
      if (this.exitCode === 0) app.quit()
      else app.exit(this.exitCode)
    }
  }

  private readonly handleBeforeQuit = (event: Electron.Event): void => {
    if (this.readyToQuit) return
    event.preventDefault()
    void this.shutdown(0)
  }

  private readonly handleWindowAllClosed = (): void => {
    currentPlatform.handleAllWindowsClosed(() => app.quit())
  }

  private readonly handleTerminationSignal = (): void => {
    void this.shutdown(0)
  }
}

/** 按组合根注入的宿主设施创建主程序。 */
export function createApplication(options: ApplicationOptions): ApplicationApi {
  return new Application(options)
}
