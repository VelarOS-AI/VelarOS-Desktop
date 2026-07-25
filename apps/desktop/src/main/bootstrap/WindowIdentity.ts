import { toNullable } from '@velaros-ai/core'
import { BrowserWindow } from 'electron'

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
  kind: VelarWindowKind
): void {
  windowIdentities.set(window, { kind })
}

function getVelarWindowIdentity(window: BrowserWindow): Nullable<VelarWindowIdentity> {
  return toNullable(windowIdentities.get(window))
}

/**
 * hook 目标窗口窄查询：Desktop 会话统一取承载主聊天桥的主窗口。
 */
function getVelarHookTargetWindow(): Nullable<BrowserWindow> {
  return selectHookTargetWindow({
    windows: BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()),
    identityOf: getVelarWindowIdentity,
  })
}

export {
  getVelarHookTargetWindow,
  getVelarWindowIdentity,
  tagVelarWindow,
}
