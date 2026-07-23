import { BrowserWindow } from 'electron'

import { toNullable } from '@velaros/core'

function isStandaloneWorkbenchWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  const route = new URL(routeText, 'http://velaros.local')
  return route.pathname === '/workbench' && route.searchParams.get('standalone') === '1'
}

function isBrowserPreviewWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  return new URL(routeText, 'http://velaros.local').pathname === '/browser-preview'
}

/** 桌面宠物/轻窗/本地历史等工具窗：不挂 MainApp，没有聊天 hook 桥，不能当会话窗口。 */
const AuxiliaryUtilityWindowRoutes = new Set(['/pet', '/light', '/file-history'])

function isAuxiliaryUtilityWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  return AuxiliaryUtilityWindowRoutes.has(new URL(routeText, 'http://velaros.local').pathname)
}

export function getVelarHookTargetWindow(projectRoot?: string): Nullable<BrowserWindow> {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
  const normalizedProjectRoot = projectRoot?.trim()
  // 无 projectRoot（chat 会话）：优先主窗口（承载 chat + 全部 folder），
  // 别落到恰好排在前面的 standalone 工作台/画中画/宠物等工具窗：它们要么 ChatProvider
  // 被项目 scope 隔离，要么根本不挂 MainApp，都没有主聊天 hook bridge。
  if (!normalizedProjectRoot)
    return toNullable(
      windows.find(
        (window) =>
          !isStandaloneWorkbenchWindow(window) &&
          !isBrowserPreviewWindow(window) &&
          !isAuxiliaryUtilityWindow(window)
      ) ?? windows[0]
    )

  const matchingWorkbenchWindow = windows.find((window) => {
    const rendererUrlText = window.webContents.getURL()
    if (!URL.canParse(rendererUrlText)) return false

    const rendererUrl = new URL(rendererUrlText)
    const routeText = rendererUrl.hash.slice(1)
    if (!URL.canParse(routeText, 'http://velaros.local')) return false

    const route = new URL(routeText, 'http://velaros.local')
    return (
      route.pathname === '/workbench' &&
      route.searchParams.get('projectRootPath')?.trim() === normalizedProjectRoot
    )
  })
  if (matchingWorkbenchWindow) return matchingWorkbenchWindow

  return toNullable(
    windows.find((window) => window.webContents.getURL().includes('#/workbench')) ??
      BrowserWindow.getFocusedWindow() ??
      windows[0]
  )
}
