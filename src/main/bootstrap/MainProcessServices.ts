import { MainProcessComposition, type MainProcessServiceBundle } from './MainProcessComposition'
import {
  ChatIpcAdapter,
  ConfigIpcAdapter,
  KnowledgeIpcAdapter,
  MemoryIpcAdapter,
  ModelIpcAdapter,
  SelfIterationIpcAdapter,
  SystemIpcAdapter,
  ToolIpcAdapter,
  WorkbenchIpcAdapter,
} from '../ipc'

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
  private readonly services: MainProcessServiceBundle

  constructor(private readonly composition: MainProcessComposition) {
    this.services = this.composition.createServiceBundle()
  }

  async warmup(): Promise<void> {
    this.services.toolService.warmup()
    await this.services.knowledgeService.warmup()
    await this.services.memoryService.warmup()
  }

  registerHandlers(): void {
    new ConfigIpcAdapter(this.services.configService).register()
    new ChatIpcAdapter(this.services.chatService).register()
    new SystemIpcAdapter(this.services.systemService).register()
    new WorkbenchIpcAdapter(this.services.workbenchService).register()
    new SelfIterationIpcAdapter(this.services.selfIterationService).register()
    new KnowledgeIpcAdapter(this.services.knowledgeService).register()
    new MemoryIpcAdapter(this.services.memoryService).register()
    new ModelIpcAdapter(this.services.modelService).register()
    new ToolIpcAdapter(this.services.toolService).register()
  }

  disposeBrowserSessions(): void {
    this.services.executionRuntime.dispose()
  }

  dispose(): void {
    this.disposeBrowserSessions()
    this.services.selfIterationService.dispose()
    this.services.knowledgeService.close()
    this.services.memoryService.close()
  }
}

export { MainProcessServices }
