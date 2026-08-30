import { contextBridge, ipcRenderer } from 'electron'

import { normalizeDesktopHostPlatform } from '@velaros/ipc'

import { createRendererIpcBridge } from './IpcBridge'

contextBridge.exposeInMainWorld('electron', {
  hostPlatform: normalizeDesktopHostPlatform(process.platform),
  ipcRenderer: createRendererIpcBridge(ipcRenderer),
})
