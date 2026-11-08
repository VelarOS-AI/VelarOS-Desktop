import type { DesktopHostPlatform, RendererIpcBridge } from '@velaros/ipc'

declare global {
  interface Window {
    electron: {
      hostPlatform: DesktopHostPlatform
      ipcRenderer: RendererIpcBridge
    }
  }
}

export {}
