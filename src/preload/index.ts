import { contextBridge, ipcRenderer } from 'electron'

import { normalizeDesktopHostPlatform } from '@shared/DesktopHostPlatform'

import { createRendererIpcBridge } from './IpcBridge'

contextBridge.exposeInMainWorld('electron', {
  hostPlatform: normalizeDesktopHostPlatform(process.platform),
  ipcRenderer: createRendererIpcBridge(ipcRenderer),
})
