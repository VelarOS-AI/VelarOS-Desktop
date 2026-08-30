import type { RendererIpcBridge } from './IpcBridge'
import type { DesktopHostPlatform } from '@shared/DesktopHostPlatform'

declare global {
  interface Window {
    electron: {
      hostPlatform: DesktopHostPlatform
      ipcRenderer: RendererIpcBridge
    }
  }
}

export {}
