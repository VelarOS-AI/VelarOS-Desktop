import { contextBridge, ipcRenderer } from 'electron'

import { createRendererIpcBridge } from './IpcBridge'

contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: createRendererIpcBridge(ipcRenderer),
})
