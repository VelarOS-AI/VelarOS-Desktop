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
 * `WindowManager` 在每个创建路径打标（唯一写入点）；查询方经此处的窄查询按标签判定，
 * 不再解析 renderer URL hash 反推窗口类型。WeakMap 随窗口对象回收，无需 closed 清理。
 */
const windowIdentities = new WeakMap<BrowserWindow, VelarWindowIdentity>()

/** 创建窗口时打标（WindowManager 专用）。 */
function tagVelarWindow(window: BrowserWindow, kind: VelarWindowKind): void {
  windowIdentities.set(window, { kind })
}

function getVelarWindowIdentity(window: BrowserWindow): Nullable<VelarWindowIdentity> {
  return toNullable(windowIdentities.get(window))
}

/**
 * 应用自己的窗口：去掉已销毁的和浏览器后台页面。广播应用消息、Dock 激活时判断还有没有窗口都按它算。
 */
function listAppWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && windowIdentities.get(window)?.kind !== 'browser-background'
  )
}

/** 浏览器会话的后台页面窗口。 */
function listBrowserBackgroundWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && windowIdentities.get(window)?.kind === 'browser-background'
  )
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

export { getVelarHookTargetWindow, listAppWindows, listBrowserBackgroundWindows, tagVelarWindow }
