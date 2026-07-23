import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

/**
 * 独立 VelarOS Workbench 应用的主进程骨架。
 *
 * 只负责窗口生命周期：创建窗口、加载渲染进程壳、macOS 激活重开、非 macOS 全部关闭即退出。它不装配
 * kernel、IPC 或托盘——那些随 kernel-protocol 客户端在后续批次接入。electron-builder 级打包不在本批
 * 范围（见 docs/ecosystem-repo-topology.md T3）。
 */
const WorkbenchWindowWidth = 1280
const WorkbenchWindowHeight = 800

function createWorkbenchWindow(): void {
  const window = new BrowserWindow({
    width: WorkbenchWindowWidth,
    height: WorkbenchWindowHeight,
    show: false,
    title: 'VelarOS Workbench',
    webPreferences: {
      sandbox: false,
    },
  })

  window.on('ready-to-show', () => {
    window.show()
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  createWorkbenchWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWorkbenchWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

export { createWorkbenchWindow }
