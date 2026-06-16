import type { ComputerSidecarManager } from '@velaros/computer-runtime'
import { AppError } from '@velaros/core/error'

import type { ToolComputerApi } from '../../tools/ToolTypes'

interface BuildComputerToolContextArgs {
  abortSignal: AbortSignal
  /** Long-lived desktop-control sidecar; absent when Computer Use is not wired. */
  computerRuntime?: ComputerSidecarManager
}

/**
 * Computer Use 工具上下文：把 OS 级桌面控制 sidecar 适配成给工具用的 computer API。
 *
 * sidecar 是进程级长生命周期单例（在 bootstrap 注入），这里只做按调用的适配。
 * 未注入 runtime 时返回明确的「不可用」状态/错误，工具据此走 graceful 降级。
 */
class ComputerToolContext {
  public buildComputer(args: BuildComputerToolContextArgs): ToolComputerApi {
    const requireRuntime = (): ComputerSidecarManager => {
      if (!args.computerRuntime) {
        throw new AppError('PLATFORM', '桌面控制运行时未启用（computer-runtime 未注入）。')
      }
      return args.computerRuntime
    }

    return {
      ensureAvailable: async () => {
        if (!args.computerRuntime) return {
            available: false,
            reason: 'helper-missing',
            detail: '桌面控制运行时未启用。',
          }
        return args.computerRuntime.ensureAvailable()
      },
      screenSize: () => requireRuntime().screenSize(),
      screenshot: (options) => requireRuntime().screenshot(options),
      mouseMove: (x, y) => requireRuntime().mouseMove(x, y),
      click: (x, y, options) => requireRuntime().leftClick(x, y, options),
      typeText: (text) => requireRuntime().typeText(text),
      key: (keys) => requireRuntime().key(keys),
    }
  }
}

export { ComputerToolContext }
