import { BrowserWindow } from 'electron'

import { toNullable } from '@velaros/core'

import {
  selectHookTargetWindow,
  type VelarWindowIdentity,
  type VelarWindowKind,
} from './WindowIdentityCore'

/**
 * 窗口身份标签登记处（Electron 半边）。
 *
 * `WindowManager` 在每个创建路径打标（唯一写入点）；查询方经此处的窄查询按标签判定，
 * 不再解析 renderer URL hash 反推窗口类型。WeakMap 随窗口对象回收，无需 closed 清理。
 */
const windowIdentities = new WeakMap<BrowserWindow, VelarWindowIdentity>()

/** 创建窗口时打标（WindowManager 专用）。 */
function tagVelarWindow(
  window: BrowserWindow,
  kind: VelarWindowKind,
  projectRoot?: LooseOptional<string>
): void {
  windowIdentities.set(window, { kind, projectRoot: projectRoot?.trim() || null })
}

function getVelarWindowIdentity(window: BrowserWindow): Nullable<VelarWindowIdentity> {
  return toNullable(windowIdentities.get(window))
}

/**
 * hook 目标窗口窄查询：chat 会话取主窗口，workbench 会话按项目根路由到 standalone 窗口。
 * 选择规则见 {@link selectHookTargetWindow}。
 */
function getVelarHookTargetWindow(projectRoot?: string): Nullable<BrowserWindow> {
  return selectHookTargetWindow({
    windows: BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()),
    identityOf: getVelarWindowIdentity,
    focusedWindow: BrowserWindow.getFocusedWindow(),
    projectRoot,
  })
}

/** 按项目根匹配已打开的 standalone Workbench 窗口（projectId-only 窗口无项目根标签，不命中）。 */
function findVelarWorkbenchWindowByRootPath(projectRootPath: string): Nullable<BrowserWindow> {
  const normalizedRoot = projectRootPath.trim()
  if (!normalizedRoot) return null

  return toNullable(
    BrowserWindow.getAllWindows().find((window) => {
      if (window.isDestroyed()) return false
      const identity = getVelarWindowIdentity(window)
      return identity?.kind === 'workbench' && identity.projectRoot === normalizedRoot
    })
  )
}

export {
  findVelarWorkbenchWindowByRootPath,
  getVelarHookTargetWindow,
  getVelarWindowIdentity,
  tagVelarWindow,
}
