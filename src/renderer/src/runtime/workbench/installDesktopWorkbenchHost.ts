import { installWorkbenchHost } from '@velaros/workbench/host'

import { rendererIpc } from '@/ipc'

/**
 * VelarOS Desktop 对 Workbench 产品端口的当前适配器。
 * 依赖方向只能是 Desktop runtime -> Workbench port，Workbench feature 不得反向读取 renderer IPC。
 */
export function installDesktopWorkbenchHost(): void {
  installWorkbenchHost({
    kernel: {
      project: rendererIpc.workbench,
      sessions: rendererIpc.chat,
      settings: rendererIpc.settings,
      workspace: rendererIpc.workspace,
    },
    shell: rendererIpc.app,
  })
}
