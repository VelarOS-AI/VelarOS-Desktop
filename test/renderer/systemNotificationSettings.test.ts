import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('permission settings exposes and renders the system notifications switch', () => {
  const hookSource = readRepoFile('src/renderer/src/hooks/settings/usePermissionSettings.ts')
  const sectionSource = readRepoFile(
    'src/renderer/src/components/settings/sections/PermissionsSettingsSection.tsx'
  )
  const systemSectionSource = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const actionsSource = readRepoFile(
    'src/renderer/src/hooks/app/provider/useSystemConfigActions.ts'
  )

  expect(hookSource).toContain('systemNotificationsEnabledLabel')
  expect(hookSource).toContain('requestSystemNotificationPermission')
  expect(hookSource).toContain('rendererIpc.settings.requestSystemNotificationPermission')
  expect(hookSource).toContain('globalThis.Notification')
  expect(hookSource).toContain('NotificationApi.requestPermission')
  expect(hookSource).toContain('systemNotificationsPermissionStatus: permissionStatus')
  expect(hookSource).toContain('systemNotificationsEnabled: permissionStatus ===')
  expect(hookSource).not.toContain('messageLatest.current.warning')
  expect(hookSource).not.toContain('systemNotificationsPermissionDenied')
  expect(sectionSource).toContain('PermissionToggleCard items={permissions.items}')
  expect(systemSectionSource).not.toContain('settings.advancedRuntime.systemNotificationsEnabled')
  expect(actionsSource).toContain('patch.systemNotificationsEnabled')
  expect(actionsSource).toContain('patch.systemNotificationsPermissionStatus')
})

test('system notification permission request is exposed through main IPC', () => {
  const channelsSource = readRepoFile('packages/ipc/src/channels.ts')
  const contractsSource = readRepoFile('packages/ipc/src/contracts.ts')
  const rendererIpcSource = readRepoFile('src/renderer/src/ipc/index.ts')
  const systemIpcSource = readRepoFile('src/main/system/Ipc.ts')

  expect(channelsSource).toContain('System_RequestNotificationPermission')
  expect(contractsSource).toContain('[IpcChannel.System_RequestNotificationPermission]')
  expect(rendererIpcSource).toContain('requestSystemNotificationPermission')
  expect(systemIpcSource).toContain('System_RequestNotificationPermission')
})

test('system notification setting has English and Chinese copy', () => {
  const enSource = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')
  const zhSource = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')

  expect(enSource).toContain('systemNotificationsEnabledLabel')
  expect(enSource).toContain('System notifications')
  expect(zhSource).toContain('systemNotificationsEnabledLabel')
  expect(zhSource).toContain('系统通知')
})
