import type { HostIdleSignalPort } from '@velaros-ai/memory-adapter-kernel'
import { BrowserWindow, powerMonitor } from 'electron'

/**
 * Desktop 的宿主空闲信号实现。
 *
 * 记忆适配器本体 host 无关；MemoryDreamScheduler 需要的空闲/电池/前台读数在 Desktop 上来自
 * Electron（powerMonitor / BrowserWindow）。这个工厂是端口的 Electron 实现，留在 apps/desktop
 * 胶水层，读数语义与原 DreamScheduler 内联的 Electron 调用逐字节等价。
 */
function createDesktopMemoryHostIdleSignal(): HostIdleSignalPort {
  return {
    getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
    isOnBatteryPower: () => powerMonitor.isOnBatteryPower(),
    isAppFocused: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
  }
}

export { createDesktopMemoryHostIdleSignal }
