import type { RendererIpcBridge } from './IpcBridge'

declare global {
  interface Window {
    electron: {
      ipcRenderer: RendererIpcBridge
    }
  }
}

export {}
