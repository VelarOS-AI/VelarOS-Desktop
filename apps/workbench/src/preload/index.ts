/**
 * 独立 Workbench 应用 preload：把项目枢纽与项目文件系统 IPC 面桥接为
 * `window.velarosWorkbenchProjectHub` / `window.velarosWorkbenchFs`。
 *
 * 只做通道转发，不含业务逻辑；桥面形状的单一权威是 shared/projectHub.ts 的
 * `WorkbenchProjectHubBridge` 与 shared/workbenchFs.ts 的 `WorkbenchFsBridge` 契约。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import {
  type WorkbenchProjectHubBridge,
  WorkbenchProjectHubChannels,
} from '../shared/projectHub'
import { type WorkbenchFsBridge, WorkbenchFsChannels } from '../shared/workbenchFs'

const projectHubBridge: WorkbenchProjectHubBridge = {
  getState: () => ipcRenderer.invoke(WorkbenchProjectHubChannels.getState),
  openProjectDialog: () => ipcRenderer.invoke(WorkbenchProjectHubChannels.openProjectDialog),
  openProjectPath: (path) => ipcRenderer.invoke(WorkbenchProjectHubChannels.openProjectPath, path),
  pickNewProjectLocation: () =>
    ipcRenderer.invoke(WorkbenchProjectHubChannels.pickNewProjectLocation),
  createProject: (locationPath, name) =>
    ipcRenderer.invoke(WorkbenchProjectHubChannels.createProject, locationPath, name),
  removeRecentProject: (path) =>
    ipcRenderer.invoke(WorkbenchProjectHubChannels.removeRecentProject, path),
  closeProject: () => ipcRenderer.invoke(WorkbenchProjectHubChannels.closeProject),
  onStateChanged: (listener) => subscribe(WorkbenchProjectHubChannels.stateChanged, listener),
  onMenuCommand: (listener) => subscribe(WorkbenchProjectHubChannels.menuCommand, listener),
}

const fsBridge: WorkbenchFsBridge = {
  listDirectory: (request) => ipcRenderer.invoke(WorkbenchFsChannels.listDirectory, request),
  readFile: (request) => ipcRenderer.invoke(WorkbenchFsChannels.readFile, request),
}

contextBridge.exposeInMainWorld('velarosWorkbenchProjectHub', projectHubBridge)
contextBridge.exposeInMainWorld('velarosWorkbenchFs', fsBridge)

function subscribe<TPayload>(
  channel: string,
  listener: (payload: TPayload) => void
): () => void {
  const handler = (_event: IpcRendererEvent, payload: TPayload): void => {
    listener(payload)
  }

  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}
