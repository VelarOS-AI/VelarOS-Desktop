import { MainProcessComposition, type MainProcessServiceBundle } from './MainProcessComposition'
import { createMainProcessIpcAdapters } from './MainProcessIpcAdapters'
import type { IpcAdapter } from '../ipc'

/**
 * MainProcessServices — 主进程服务生命周期管理器
 *
 * 职责：
 *  1. 通过 MainProcessComposition 创建全部 Service 实例
 *  2. warmup() — 启动预热（toolBootstrap、knowledge、memory）
 *  3. registerHandlers() — 通过 IPC 适配器层注册所有 ipcMain.handle
 *  4. dispose() — 释放资源
 *
 * IPC 注册已从各 Service 迁移到 src/main/ipc/ 适配器层，
 * Service 层不再直接依赖 Electron ipcMain，可独立单测。
 */
class MainProcessServices {
  /** ServiceBundle 是主进程全部业务服务和可释放运行时资源的聚合。 */
  private readonly services: MainProcessServiceBundle
  /** IPC adapter 实例需要复用，才能让 BaseIpcAdapter 的重复注册保护生效。 */
  private readonly ipcAdapters: IpcAdapter[]

  constructor(private readonly composition: MainProcessComposition) {
    this.services = this.composition.createServiceBundle()
    this.ipcAdapters = createMainProcessIpcAdapters(this.services)
  }

  /** 应用 ready 后的预热入口：注册内置工具并恢复知识/记忆索引。 */
  async warmup(): Promise<void> {
    this.services.toolService.warmup()
    await this.services.knowledgeService.warmup()
    await this.services.memoryService.warmup()
  }

  /** 注册所有 ipcMain.handle；每个 Adapter 只负责协议入口，业务仍在 Service。 */
  registerHandlers(): void {
    for (const adapter of this.ipcAdapters) {
      // TODO[主链路-06]: 逐个注册 IPC adapter；chat adapter 注册完成后，renderer 的 IpcChannel.Chat_Send 才能进入主链路。
      adapter.register()
    }
  }

  /** 窗口关闭时释放浏览器 runtime，会话级 browser/page 资源不能跨窗口残留。 */
  disposeBrowserSessions(): void {
    this.services.executionRuntime.dispose()
  }

  /** 应用退出时 flush 挂起写入、再释放所有长期资源。 */
  async disposeAsync(): Promise<void> {
    try {
      await this.services.chatService.flushPendingWrites()
    } catch {
      // flush 失败不阻断退出
    }
    try {
      // ExecutionStore 改为节流持久化后，必须 await flush 才能保证最后一批
      // execution events 写盘成功；否则进程在 250ms 内退出可能丢失状态。
      await this.services.executionService.disposeAsync()
    } catch {
      // dispose 失败不阻断退出，store 内部已记录日志
    }
    try {
      // 工作台终端子进程必须显式 SIGTERM → SIGKILL，否则 main 退出后
      // 在 detached=true 的平台上 shell 子进程会孤儿化。
      await this.services.workbenchService.closeAllTerminalSessions()
    } catch {
      // 终端清理失败不阻断退出
    }
    this.dispose()
  }

  /** 应用退出时释放所有长期资源。 */
  dispose(): void {
    this.disposeBrowserSessions()
    this.services.selfIterationService.dispose()
    this.services.knowledgeService.close()
    this.services.memoryService.close()
  }
}

export { MainProcessServices }
