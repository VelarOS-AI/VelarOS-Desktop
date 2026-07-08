import { expect, test } from 'bun:test'

import type { SystemNotificationRequest } from '@velaros/core/types'

import { SystemNotificationService } from '../../src/main/system/notifications/SystemNotificationService'

function createService(options: {
  enabled?: boolean
  focused?: boolean
  supported?: boolean
  permission?: 'granted' | 'denied' | 'unknown'
  showThrows?: boolean
} = {}) {
  const notifications: Array<{
    title: string
    body: string
    urgency: 'normal' | 'attention'
    click?: () => void
    shown: boolean
  }> = []
  let focusedMainWindow = false
  const service = new SystemNotificationService(
    {
      get systemConfig() {
        return {
          advancedRuntime: {
            systemNotificationsEnabled: options.enabled ?? true,
            systemNotificationsPermissionStatus: options.permission ?? 'granted',
          },
        }
      },
    },
    {
      isAppFocused: () => options.focused ?? false,
      isNotificationSupported: () => options.supported ?? true,
      getPermissionStatus: () => options.permission ?? 'granted',
      focusMainWindow: () => {
        focusedMainWindow = true
      },
      createNotification: ({ title, body, urgency, onClick }) => ({
        show: () => {
          if (options.showThrows) throw new Error('show failed')
          notifications.push({
            title,
            body: body ?? '',
            urgency: urgency ?? 'normal',
            click: onClick,
            shown: true,
          })
        },
      }),
    }
  )

  return {
    service,
    notifications,
    get focusedMainWindow() {
      return focusedMainWindow
    },
  }
}

const validRequest: SystemNotificationRequest = {
  source: 'tool',
  title: 'Build finished',
  body: 'The background run completed.',
}

test('returns disabled when system notifications are off', () => {
  const { service, notifications } = createService({ enabled: false, permission: 'granted' })

  const result = service.send(validRequest)

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('disabled')
  expect(notifications).toHaveLength(0)
})

test('suppresses OS notification while VelarOS is focused', () => {
  const { service, notifications } = createService({ focused: true })

  const result = service.send(validRequest)

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('app-focused')
  expect(notifications).toHaveLength(0)
})

test('rejects blank notification titles', () => {
  const { service, notifications } = createService()

  const result = service.send({ ...validRequest, title: '   ' })

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('invalid-request')
  expect(notifications).toHaveLength(0)
})

test('sends compact notification and focuses main window on click', () => {
  const harness = createService()
  const { service, notifications } = harness

  const result = service.send({
    ...validRequest,
    title: 'x'.repeat(140),
    body: 'y'.repeat(560),
    urgency: 'attention',
  })

  expect(result.sent).toBe(true)
  expect(result.suppressedReason).toBeNull()
  expect(notifications).toHaveLength(1)
  expect(notifications[0]?.title).toHaveLength(120)
  expect(notifications[0]?.body).toHaveLength(500)
  expect(notifications[0]?.urgency).toBe('attention')
  notifications[0]?.click?.()
  expect(harness.focusedMainWindow).toBe(true)
})

test('returns send-failed when notification show throws', () => {
  const { service, notifications } = createService({ showThrows: true })

  const result = service.send(validRequest)

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('send-failed')
  expect(notifications).toHaveLength(0)
})

test('returns permission-denied when OS notifications are denied', () => {
  const { service, notifications } = createService({ permission: 'denied' })

  const result = service.send(validRequest)

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('permission-denied')
  expect(notifications).toHaveLength(0)
})

test('returns permission-denied before foreground suppression when permission is unknown', () => {
  const { service, notifications } = createService({ focused: true, permission: 'unknown' })

  const result = service.send(validRequest)

  expect(result.sent).toBe(false)
  expect(result.suppressedReason).toBe('permission-denied')
  expect(notifications).toHaveLength(0)
})
