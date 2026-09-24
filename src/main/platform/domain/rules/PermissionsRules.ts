import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import { EmptyArgsSchema } from '../../adapters/ipc/schemaPrimitives'

import { isNonBlankString, isPlainObject } from '@velaros-ai/core'

/** 平台系统设置地址；未提供原生入口的平台由调用方决定产品提示。 */
export function permissionSettingsUrl(
  platform: NodeJS.Platform,
  kind: 'microphone' | 'notifications' | 'screen' | 'accessibility'
): string | undefined {
  if (platform === 'darwin') {
    const panes = {
      microphone: 'security?Privacy_Microphone',
      notifications: 'notifications',
      screen: 'security?Privacy_ScreenCapture',
      accessibility: 'security?Privacy_Accessibility',
    }
    return `x-apple.systempreferences:com.apple.preference.${panes[kind]}`
  }
  if (platform === 'win32') {
    if (kind === 'microphone') return 'ms-settings:privacy-microphone'
    if (kind === 'notifications') return 'ms-settings:notifications'
  }
  return undefined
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

export const PermissionsIpcRequestArgSchemas = {
  [IpcChannel.System_OpenMicrophoneSettings]: EmptyArgsSchema,
  [IpcChannel.System_GetMicrophonePermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestMicrophonePermission]: EmptyArgsSchema,
  [IpcChannel.System_GetScreenRecordingPermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestScreenRecordingPermission]: EmptyArgsSchema,
  [IpcChannel.System_GetAccessibilityPermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestAccessibilityPermission]: EmptyArgsSchema,
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
