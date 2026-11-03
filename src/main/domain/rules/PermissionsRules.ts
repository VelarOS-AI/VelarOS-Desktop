import { isNonBlankString, isPlainObject } from '@velaros-ai/velaros/core'

/** 系统通知设置地址；未提供原生入口的平台由调用方决定产品提示。 */
export function notificationSettingsUrl(platform: NodeJS.Platform): string | undefined {
  switch (platform) {
    case 'darwin':
      return 'x-apple.systempreferences:com.apple.preference.notifications'
    case 'win32':
      return 'ms-settings:notifications'
    default:
      return undefined
  }
}

/** 网页同步检查只放行普通交互；设备、位置和剪贴板读取由请求流程决定。 */
export const WebviewPermissionCheckAllowList: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'fullscreen',
  'pointerLock',
])

/** 从 Electron 权限附加信息读取非空字符串。 */
export function readPermissionDetailString(details: unknown, key: string): Nullable<string> {
  if (!isPlainObject(details)) return null
  const value = details[key]
  return isNonBlankString(value) ? value : null
}
