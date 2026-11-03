import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import {
  DesktopPermissionService,
  type DesktopPermissionServiceOptions,
} from '../../../../src/main/application/services/DesktopPermissionService'

function fixture(overrides: Partial<DesktopPermissionServiceOptions> = {}) {
  const opened: string[] = []
  const service = new DesktopPermissionService({
    platform: 'darwin',
    isNotificationSupported: () => true,
    getNotificationPermissionStatus: () => 'unknown',
    openExternal: async (url) => {
      opened.push(url)
    },
    ...overrides,
  })
  return { service, opened }
}

void test('notification settings do not imply granted and subsequent requests read current configuration', async () => {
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
