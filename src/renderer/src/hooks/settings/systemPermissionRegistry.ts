import type { AppResourcePluginSystemPermission, SystemModOverview } from '@velaros/ipc'

export type RegisteredSystemPermissionId = AppResourcePluginSystemPermission

const RingPermissionSystemPermissionMap = Object.freeze({
  'screen:capture': 'screenRecording',
  'input:control': 'accessibility',
} as const satisfies Readonly<Record<string, RegisteredSystemPermissionId>>)

/**
 * 系统权限注册表：同一权限可由多个 Mod/插件声明，最终按权限 id 合并为一行。
 * 麦克风由 Desktop 默认语音输入注册；系统通知由后台任务宿主注册。
 */
export function collectRegisteredSystemPermissionIds(input: {
  readonly modOverview: Nullable<SystemModOverview>
  readonly pluginPermissions: ReadonlySet<AppResourcePluginSystemPermission>
}): ReadonlySet<RegisteredSystemPermissionId> {
  const registered = new Set<RegisteredSystemPermissionId>(['microphone', 'notification'])

  for (const pack of [...(input.modOverview?.packs ?? []), ...(input.modOverview?.bundled ?? [])]) {
    if (pack.status !== 'active' && pack.status !== 'partial') continue
    for (const permission of pack.declaredPermissions) {
      const systemPermission =
        RingPermissionSystemPermissionMap[
          permission as keyof typeof RingPermissionSystemPermissionMap
        ]
      if (systemPermission) registered.add(systemPermission)
    }
  }

  for (const permission of input.pluginPermissions) registered.add(permission)

  return registered
}
