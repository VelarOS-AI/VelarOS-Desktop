import { app } from 'electron'

/**
 * Electron 单实例锁。
 *
 * 约束：同一个 app 只允许存在一个运行实例。第二次启动拿不到锁即退出，并把命令行参数
 * 通过 second-instance 事件转交给已存在的实例（当前无自定义协议/深链处理，仅用于把已有
 * 窗口恢复前置；若将来接入 open-url/深链，转发的 argv 语义须在 onSecondInstance 内消费）。
 *
 * 与数据根锁（DataRootLock）语义独立：本锁只拦「同一个 app」双开，数据根锁拦「任何进程」
 * 共写同一数据目录。
 */
interface SingleInstanceGuardOptions {
  /** 二次启动被拦截时回调（在主实例进程内触发）：恢复并前置已有窗口。 */
  onSecondInstance: (argv: string[], workingDirectory: string) => void
}

class SingleInstanceGuard {
  constructor(private readonly options: SingleInstanceGuardOptions) {}

  /**
   * 申请单实例锁。返回 false 表示已有实例在跑，调用方应立即退出（不做任何数据初始化）。
   * 返回 true 时已注册 second-instance 监听，后续二次启动会走 onSecondInstance。
   */
  public acquire(): boolean {
    const gotLock = app.requestSingleInstanceLock()
    if (!gotLock) return false

    app.on('second-instance', (_event, argv, workingDirectory) => {
      this.options.onSecondInstance(argv, workingDirectory)
    })
    return true
  }
}

export { SingleInstanceGuard }
