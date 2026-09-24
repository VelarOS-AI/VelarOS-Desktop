import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import { DesktopPermissionService, type DesktopPermissionServiceOptions } from '../../../../../src/main/platform/application/services/DesktopPermissionService'

function fixture(overrides: Partial<DesktopPermissionServiceOptions> = {}) {
  const opened: string[] = []
  const service = new DesktopPermissionService({
    platform: 'darwin',
    getMediaAccessStatus: () => 'not-determined',
    askForMicrophoneAccess: async () => false,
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

test('concurrent microphone requests share one prompt and a denied reply opens settings', async () => {
  const answer = Promise.withResolvers<boolean>()
  let prompts = 0
  let state: 'not-determined' | 'denied' = 'not-determined'
  const { service, opened } = fixture({
    getMediaAccessStatus: () => state,
    askForMicrophoneAccess: () => {
      prompts++
      return answer.promise
    },
  })
  const first = service.requestMicrophonePermission()
  assert.equal(service.requestMicrophonePermission(), first)
  await Promise.resolve()
  assert.equal(prompts, 1)
  state = 'denied'
  answer.resolve(false)
  assert.equal(await first, 'denied')
  assert.deepEqual(opened, [
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  ])
  await service.requestMicrophonePermission()
  assert.equal(prompts, 1)
  assert.equal(opened.length, 2)
})

test('a failed native microphone prompt can be retried and settings failure is reported as current permission', async () => {
  const failure = new Error('native permission prompt failed')
  let attempt = 0
  const { service } = fixture({
    askForMicrophoneAccess: async () => {
      if (attempt++ === 0) throw failure
      return true
    },
  })
  await assert.rejects(service.requestMicrophonePermission(), (error) => error === failure)
  assert.equal(await service.requestMicrophonePermission(), 'granted')
  const denied = fixture({
    getMediaAccessStatus: () => 'denied',
    openExternal: async () => {
      throw new Error('settings unavailable')
    },
  })
  assert.equal(await denied.service.requestMicrophonePermission(), 'denied')
  await assert.rejects(denied.service.openMicrophoneSettings(), /settings unavailable/)
})

test('Windows reads native microphone state and Linux bypasses media prompts without opening settings', async () => {
  for (const platform of ['win32', 'linux'] as const) {
    const { service, opened } = fixture({
      platform,
      getMediaAccessStatus: () => 'denied',
      askForMicrophoneAccess: async () => assert.fail('macOS prompt must not be used'),
      triggerScreenCapturePermission: async () =>
        assert.fail('macOS screen trigger must not be used'),
      isTrustedAccessibilityClient: () => assert.fail('macOS accessibility query must not be used'),
    })
    assert.equal(
      await service.requestMicrophonePermission(),
      platform === 'win32' ? 'denied' : 'granted'
    )
    assert.equal(await service.requestScreenRecordingPermission(), 'granted')
    assert.equal(await service.requestAccessibilityPermission(), true)
    assert.deepEqual(opened, platform === 'win32' ? ['ms-settings:privacy-microphone'] : [])
  }
})

test('screen request opens settings after capture failure and reads the updated status', async () => {
  const trigger = Promise.withResolvers<void>()
  let state: 'denied' | 'granted' = 'denied'
  let captures = 0
  const { service } = fixture({
    getMediaAccessStatus: () => state,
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
