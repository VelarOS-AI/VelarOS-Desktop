import { expect, test } from 'bun:test'

import { DefaultSystemConfig } from '@velaros/core/constants/config'

import { ConfigNormalizer } from '../../src/main/config/Normalizer'

test('system notifications default to disabled until permission is granted', () => {
  expect(DefaultSystemConfig.advancedRuntime.systemNotificationsEnabled).toBe(false)
  expect(DefaultSystemConfig.advancedRuntime.systemNotificationsPermissionStatus).toBe('unknown')
})

test('config normalizer only enables system notifications with granted permission', () => {
  const normalizer = new ConfigNormalizer()
  const normalized = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        systemNotificationsEnabled: true,
        systemNotificationsPermissionStatus: 'granted',
      },
    },
  })

  expect(normalized.system.advancedRuntime.systemNotificationsEnabled).toBe(true)
  expect(normalized.system.advancedRuntime.systemNotificationsPermissionStatus).toBe('granted')
})

test('config normalizer refuses enabled system notifications without permission', () => {
  const normalizer = new ConfigNormalizer()
  const normalized = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        systemNotificationsEnabled: true,
        systemNotificationsPermissionStatus: 'denied',
      },
    },
  })

  expect(normalized.system.advancedRuntime.systemNotificationsEnabled).toBe(false)
  expect(normalized.system.advancedRuntime.systemNotificationsPermissionStatus).toBe('denied')
})
