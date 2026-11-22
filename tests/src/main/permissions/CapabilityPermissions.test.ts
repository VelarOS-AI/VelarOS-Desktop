import { expect, test } from 'bun:test'

import { DesktopPermissionService } from '../../../../src/main/application/services/DesktopPermissionService'

test('capability permissions are registered, read without prompting, and refresh after returning from settings', async () => {
  const opened: string[] = []
  const requested: string[] = []
  let granted = false
  const service = new DesktopPermissionService({
    platform: 'darwin',
    isNotificationSupported: () => true,
    getNotificationPermissionStatus: () => 'unknown',
    openExternal: async (url) => {
      opened.push(url)
    },
    capabilities: {
      list: () => [
        { id: 'screen-recording', plugin: 'Computer Use' },
        { id: 'accessibility', plugin: 'Computer Use' },
      ],
      status: () => (granted ? 'granted' : 'denied'),
      request: async (id) => {
        requested.push(id)
      },
    },
  })
  expect(service.listCapabilityPermissions()).toHaveLength(2)
  expect(opened).toEqual([])
  expect(requested).toEqual([])
  const first = service.requestCapabilityPermission('screen-recording')
  expect(service.requestCapabilityPermission('screen-recording')).toBe(first)
  expect((await first).status).toBe('denied')
  expect(requested).toEqual(['screen-recording'])
  expect(opened).toEqual([
    'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  ])
  granted = true
  expect(service.listCapabilityPermissions().every((item) => item.status === 'granted')).toBe(true)
  await service.requestCapabilityPermission('accessibility')
  expect(opened).toHaveLength(1)
  expect(requested).toEqual(['screen-recording'])
})

test('Windows desktop capabilities are granted without invoking a permission prompt', async () => {
  const service = new DesktopPermissionService({
    platform: 'win32',
    isNotificationSupported: () => true,
    getNotificationPermissionStatus: () => 'unknown',
    openExternal: async () => {
      throw new Error('Unexpected system settings request')
    },
    capabilities: {
      list: () => [
        { id: 'screen-recording', plugin: 'Computer Use' },
        { id: 'accessibility', plugin: 'Computer Use' },
      ],
      status: () => {
        throw new Error('Unexpected native permission check')
      },
      request: async () => {
        throw new Error('Unexpected native permission request')
      },
    },
  })

  expect(
    service.listCapabilityPermissions().map(({ id, status, canRequest }) => ({
      id,
      status,
      canRequest,
    }))
  ).toEqual([
    { id: 'screen-recording', status: 'granted', canRequest: false },
    { id: 'accessibility', status: 'granted', canRequest: false },
  ])
  await expect(service.requestCapabilityPermission('screen-recording')).rejects.toMatchObject({
    code: 'UNAVAILABLE',
  })
})
