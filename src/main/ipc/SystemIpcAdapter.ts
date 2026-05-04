/**
 * SystemIpcAdapter — System 相关 IPC 注册适配器
 *
 * SystemService.registerHandlers 内部逻辑复杂（含大量 BrowserWindow 上下文），
 * 本适配器采用桥接模式：直接委托给 SystemService.registerHandlers()，
 * 保持与其他 Adapter 统一的 register() 接口约定。
 * 后续可逐步将 registerHandlers 内具体 handle 迁移至此。
 */
import type { SystemService } from '../services/system/SystemService'

export class SystemIpcAdapter {
  private registered = false

  constructor(private readonly systemService: SystemService) {}

  register(): void {
    if (this.registered) return
    this.systemService.registerHandlers()
    this.registered = true
  }
}
