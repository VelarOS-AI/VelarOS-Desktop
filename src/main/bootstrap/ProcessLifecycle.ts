import { Log } from '@velaros-ai/core'
import { currentSystemPlatform as platformCompatibility } from '@velaros-ai/system'
import { app } from 'electron'

interface MainProcessLifecycleOptions {
  /** 退出前释放业务资源（服务、会话等）。 */
  disposeResources: () => Promise<void>
  log: ReturnType<typeof Log.tag>
}

/**
 * Electron 主进程生命周期协调器。
 *
 * 统一收敛 before-quit、window-all-closed 与 POSIX 信号，保证 shutdown 只执行一次，
 * 并在正常退出时走 graceful quit 以 flush renderer 存储。
 */
class MainProcessLifecycle {
  private shutdownCompletion: Nullable<Promise<void>> = null
  private readyToQuit = false

  constructor(private readonly options: MainProcessLifecycleOptions) {}

  public get isShuttingDown(): boolean {
    return this.shutdownCompletion !== null
  }

  /** 绑定所有进程/应用级退出入口。须在 app ready 之前调用。 */
  public bind(): void {
    app.on('before-quit', this.handleBeforeQuit)
    app.on('window-all-closed', this.handleWindowAllClosed)
    process.once('SIGINT', this.handleTerminationSignal)
    process.once('SIGTERM', this.handleTerminationSignal)
    process.once('SIGHUP', this.handleTerminationSignal)
  }

  /** 主进程唯一退出通道：先释放资源，再 flush 日志并退出。 */
  public shutdown(exitCode: number): Promise<void> {
    // 先登记退出回执，重复退出和信号入口共同等待这一轮真实清理。
    this.shutdownCompletion ??= Promise.resolve().then(() => this.finishShutdown(exitCode))
    return this.shutdownCompletion
  }

  private async finishShutdown(exitCode: number): Promise<void> {
    try {
      await this.options.disposeResources()
    } catch (error) {
      this.options.log.caught('main resources dispose failed', error)
    }

    try {
      await Log.dispose()
    } finally {
      // 只有资源与日志收尾之后，才允许 Electron 进入 will-quit 并释放数据根锁。
      this.readyToQuit = true
      // app.exit() 是硬退出，会立即 SIGKILL renderer 进程，导致：
      //   1. renderer 的 beforeunload 不触发
      //   2. Chromium localStorage 的异步 flush 被中断，磁盘上是旧数据
      //   3. 重启后 chat 回复丢失
      // exitCode=0 时改用 app.quit()：触发完整 graceful shutdown 序列
      //   （`before-quit` → 窗口关闭 → `beforeunload` → 渲染进程优雅退出
      //    → Chromium 将 storage 刷盘 → `will-quit` → `quit`）
      // 非零 exitCode（启动失败等异常路径）保留 app.exit() 快速退出。
      if (exitCode === 0) {
        app.quit()
      } else {
        app.exit(exitCode)
      }
    }
  }

  private readonly handleBeforeQuit = (event: Electron.Event): void => {
    if (this.readyToQuit) return

    event.preventDefault()
    void this.shutdown(0)
  }

  private readonly handleWindowAllClosed = (): void => {
    platformCompatibility.handleAllWindowsClosed(() => app.quit())
  }

  private readonly handleTerminationSignal = (): void => {
    void this.shutdown(0)
  }
}

export { MainProcessLifecycle }
