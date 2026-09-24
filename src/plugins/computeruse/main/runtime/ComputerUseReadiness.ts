import { createRequire } from 'node:module'

import { computerHelperLocator } from '@main/platform/bootstrap/assembly/SharedResources'

const require = createRequire(import.meta.url)

/** 插件资源、系统权限二者都就绪时，Computer Use 工具才进入本轮工具面。 */
export function isComputerUseRuntimeReady(): boolean {
  if (!computerHelperLocator.resolve()) return false
  return isDesktopPermissionsGranted()
}

function isDesktopPermissionsGranted(): boolean {
  if (process.platform !== 'darwin') return true
  try {
    // 延迟解析 Electron：插件工具目录可在普通 Bun/Node 进程读取本模块，不要求 Electron ABI。
    const { systemPreferences } = require('electron') as typeof import('electron')
    const screenGranted = systemPreferences.getMediaAccessStatus('screen') === 'granted'
    const accessibilityGranted = systemPreferences.isTrustedAccessibilityClient(false)
    return screenGranted && accessibilityGranted
  } catch {
    // arch-guard:silent-catch-ok 系统权限探测异常按就绪放行，由后续实际调用报错
    return true
  }
}
