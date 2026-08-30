import type { RendererIpcBridge } from './IpcBridge'
import type { DesktopHostPlatform } from '@velaros/ipc'

declare global {
  interface Window {
    electron: {
      hostPlatform: DesktopHostPlatform
      ipcRenderer: RendererIpcBridge
    }
  }
}

export {}
