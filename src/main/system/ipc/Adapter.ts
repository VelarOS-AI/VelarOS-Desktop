import type { SystemService } from '../service/SystemService'
import { IpcEndpoint } from '../../ipc/Base'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import { registerAppIpc } from './App'
import { registerBrowserIpc } from './Browser'
import { registerFileIpc } from './Files'
import { registerGitIpc } from './Git'
import { registerOverviewIpc } from './Overview'
import { registerWorkspaceIpc } from './Workspace'

/**
 * 系统 IPC 装配器。
 *
 * 具体 channel 按领域拆到 system/*.ts；这里只固定注册顺序并提供统一的
 * Result 包装入口。
 */
class SystemIpc extends IpcEndpoint {
  constructor(private readonly systemService: SystemService) {
    super()
  }

  protected registerHandlers(): void {
    const register: RegisterIpcResult = (channel, handler) => {
      this.handleResult(channel, handler)
    }

    registerOverviewIpc(register, this.systemService)
    registerBrowserIpc(register, this.systemService)
    registerFileIpc(register, this.systemService)
    registerAppIpc(register, this.systemService)
    registerWorkspaceIpc(register, this.systemService)
    registerGitIpc(register, this.systemService)
  }
}

export { SystemIpc, SystemIpc as SystemIpcAdapter }
