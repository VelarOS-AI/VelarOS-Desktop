import type { DesktopHostPlatform } from '@velaros/ipc'

import type { RendererIpcBridge } from './IpcBridge'

declare global {
  interface Window {
    electron: {
      hostPlatform: DesktopHostPlatform
      ipcRenderer: RendererIpcBridge
    }
  }
}

export {}
