import type { AppResourcePluginSystemPermission } from '@velaros/ipc'

export type RegisteredSystemPermissionId = AppResourcePluginSystemPermission

/**
 * 系统权限注册表：同一权限可由多个插件声明，最终按权限 id 合并为一行。
 * 麦克风由 Desktop 默认语音输入注册；系统通知由后台任务宿主注册。
 */
export function collectRegisteredSystemPermissionIds(input: {
  readonly pluginPermissions: ReadonlySet<AppResourcePluginSystemPermission>
}): ReadonlySet<RegisteredSystemPermissionId> {
  const registered = new Set<RegisteredSystemPermissionId>(['microphone', 'notification'])
  for (const permission of input.pluginPermissions) registered.add(permission)
  return registered
}
