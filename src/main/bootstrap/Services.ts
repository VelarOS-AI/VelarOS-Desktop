import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'

import { disposeCodeIntelligenceRuntime } from '../codeIntelligence/Runtime'
import type { IpcAdapter } from '../ipc/Base'
import { SelfIterationAppTaskServer } from '../selfIteration/AppTaskServer'

import { type MainComposition, type ServiceBundle } from './Composition'
import { createIpcAdapters } from './IpcAdapters'

const log = logRuntime.tag('MainServices')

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
  /** ServiceBundle 是主进程全部业务服务和可释放运行时资源的聚合。 */
  private readonly services: ServiceBundle
  /** IPC endpoint 实例需要复用，才能让 IpcEndpoint 的重复注册保护生效。 */
  private readonly ipcAdapters: IpcAdapter[]
  private readonly selfIterationAppTaskServer: SelfIterationAppTaskServer

  constructor(private readonly composition: MainComposition) {
    this.services = this.composition.createServiceBundle()
    this.ipcAdapters = createIpcAdapters(this.services)
    this.selfIterationAppTaskServer = new SelfIterationAppTaskServer(
      this.services.selfIterationService
    )
  }

  /** 应用 ready 后的预热入口：注册内置工具并恢复知识/记忆索引。 */
  public async warmup(): Promise<void> {
    this.services.toolService.warmup()
    await Promise.all([
      this.services.knowledgeService.warmup(),
      this.services.memoryService.warmup(),
    ])
    await this.startSelfIterationAppTaskServer()
  }

  /** 注册所有 ipcMain.handle；每个 Adapter 只负责协议入口，业务仍在 Service。 */
  public registerHandlers(): void {
    for (const adapter of this.ipcAdapters) {
      // TODO[主链路-06]: 逐个注册 IPC adapter；chat adapter 注册完成后，renderer 的 IpcChannel.Chat_Send 才能进入主链路。
      adapter.register()
    }
  }

  /** 窗口关闭时释放浏览器 runtime，会话级 browser/page 资源不能跨窗口残留。 */
  public disposeBrowserSessions(): void {
    this.services.executionRuntime.dispose()
  }

  /** 应用退出时 flush 挂起写入、再释放所有长期资源。 */
  public async disposeAsync(): Promise<void> {
    await this.services.chatService.flushPendingWrites()
    await this.services.executionService.disposeAsync()
    await this.services.workbenchService.closeAllTerminalSessions()
    await disposeCodeIntelligenceRuntime()
    await this.selfIterationAppTaskServer.stop()
    this.dispose()
  }

  /** 应用退出时释放所有长期资源。 */
  public dispose(): void {
    void this.selfIterationAppTaskServer.stop()
    this.disposeBrowserSessions()
    this.services.selfIterationService.dispose()
    this.services.knowledgeService.close()
    this.services.memoryService.close()
  }

  private async startSelfIterationAppTaskServer(): Promise<void> {
    if (!this.selfIterationAppTaskServer.enabled) {
      return
    }

    try {
      const state = await this.selfIterationAppTaskServer.start()
      if (state.status === 'listening') {
        log.info('self-iteration app task gateway listening', {
          url: state.url,
        })
      }
    } catch (error) {
      log.warn('self-iteration app task gateway failed to start', {
        error: AppError.getMessage(error),
      })
    }
  }
}

export { MainServices }
