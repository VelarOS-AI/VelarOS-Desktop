import '../../../../src/preload/index'

import { IpcChannel } from '@velaros/ipc'
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('restartIpc', {
  bootstrap: () => ipcRenderer.invoke('restart-bootstrap'),
  ready: () => ipcRenderer.send('restart-ready'),
  onStream: (callback) => ipcRenderer.on(IpcChannel.Chat_StreamEvent, (_, value) => callback(value)),
})
