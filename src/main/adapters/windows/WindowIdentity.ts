import { BrowserWindow } from 'electron'

import { toNullable } from '@velaros-ai/velaros/core'

import {
  selectHookTargetWindow,
  type VelarWindowIdentity,
  type VelarWindowKind,
} from '../../domain/rules/WindowPolicy'

/**
 * 窗口身份标签登记处（Electron 半边）。
 *
 * 窗口创建方在各自的创建路径打标；查询方经此处的窄查询按标签判定，
 * 不再解析 renderer URL hash 反推窗口类型。WeakMap 随窗口对象回收，无需 closed 清理。
 */
const windowIdentities = new WeakMap<BrowserWindow, VelarWindowIdentity>()

/** 创建窗口时打标。 */
function tagVelarWindow(window: BrowserWindow, kind: VelarWindowKind): void {
  windowIdentities.set(window, { kind })
}

function getVelarWindowIdentity(window: BrowserWindow): Nullable<VelarWindowIdentity> {
  return toNullable(windowIdentities.get(window))
}

/** 应用窗口包括主界面与独立浏览器窗口。 */
function listAppWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => {
    const kind = windowIdentities.get(window)?.kind
    return !window.isDestroyed() && kind !== 'web-search' && kind !== 'computer-overlay'
  })
}

/**
 * hook 目标窗口窄查询：Desktop 会话统一取承载主聊天桥的主窗口。
 */
function getVelarHookTargetWindow(): Nullable<BrowserWindow> {
  return selectHookTargetWindow({
    windows: listAppWindows(),
    identityOf: getVelarWindowIdentity,
  })
}

export { getVelarHookTargetWindow, getVelarWindowIdentity, listAppWindows, tagVelarWindow }
