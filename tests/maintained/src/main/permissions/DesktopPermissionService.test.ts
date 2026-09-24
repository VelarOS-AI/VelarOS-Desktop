import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import { DesktopPermissionService, type DesktopPermissionServiceOptions } from '../../../../../src/main/platform/application/services/DesktopPermissionService'

function fixture(overrides: Partial<DesktopPermissionServiceOptions> = {}) {
  const opened: string[] = []
  const service = new DesktopPermissionService({
    platform: 'darwin',
    getScreenAccessStatus: () => 'not-determined',
    isTrustedAccessibilityClient: () => false,
    triggerScreenCapturePermission: async () => {},
    isNotificationSupported: () => true,
    getNotificationPermissionStatus: () => 'unknown',
    openExternal: async (url) => {
      opened.push(url)
    },
    ...overrides,
  })
  return { service, opened }
}

test('Windows and Linux bypass the macOS screen and accessibility prompts without opening settings', async () => {
  for (const platform of ['win32', 'linux'] as const) {
    const { service, opened } = fixture({
      platform,
      getScreenAccessStatus: () => 'denied',
      triggerScreenCapturePermission: async () =>
        assert.fail('macOS screen trigger must not be used'),
      isTrustedAccessibilityClient: () => assert.fail('macOS accessibility query must not be used'),
    })
    assert.equal(await service.requestScreenRecordingPermission(), 'granted')
    assert.equal(await service.requestAccessibilityPermission(), true)
    assert.deepEqual(opened, [])
  }
})

test('screen request opens settings after capture failure and reads the updated status', async () => {
  const trigger = Promise.withResolvers<void>()
  let state: 'denied' | 'granted' = 'denied'
  let captures = 0
  const { service } = fixture({
    getScreenAccessStatus: () => state,
    triggerScreenCapturePermission: () => {
      captures++
      return trigger.promise
    },
    openExternal: async (url) => {
      assert.equal(
        url,
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
      )
      state = 'granted'
    },
  })
  const first = service.requestScreenRecordingPermission()
  assert.equal(service.requestScreenRecordingPermission(), first)
  trigger.reject(new Error('capture denied'))
  assert.equal(await first, 'granted')
  assert.equal(captures, 1)
  assert.equal(await service.requestScreenRecordingPermission(), 'granted')
  assert.equal(captures, 1)
})

test('accessibility distinguishes a denied probe from the existing exception fallback', async () => {
  const { service, opened } = fixture()
  assert.equal(service.getAccessibilityPermissionStatus(), false)
  assert.equal(await service.requestAccessibilityPermission(), false)
  assert.deepEqual(opened, [
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  ])
  const failed = fixture({
    isTrustedAccessibilityClient: () => {
      throw new Error('probe failed')
    },
  })
  assert.equal(failed.service.getAccessibilityPermissionStatus(), true)
  assert.equal(await failed.service.requestAccessibilityPermission(), true)
})

test('notification settings do not imply granted and subsequent requests read current configuration', async () => {
  const opened = Promise.withResolvers<void>()
  let state: 'unknown' | 'granted' = 'unknown'
  let calls = 0
  const { service } = fixture({
    getNotificationPermissionStatus: () => state,
    openExternal: () => {
      calls++
      return opened.promise
    },
  })
  const first = service.requestNotificationPermission()
  assert.equal(service.requestNotificationPermission(), first)
  opened.resolve()
  assert.equal(await first, 'unknown')
  state = 'granted'
  assert.equal(await service.requestNotificationPermission(), 'granted')
  assert.equal(calls, 1)
  assert.equal(
    await fixture({ isNotificationSupported: () => false }).service.requestNotificationPermission(),
    'denied'
  )
  await assert.rejects(
    fixture({ platform: 'linux' }).service.requestNotificationPermission(),
    (error) => error instanceof AppError && error.code === 'PLATFORM'
  )
})
