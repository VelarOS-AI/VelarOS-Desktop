import { expect, test } from 'bun:test'

import type { SystemNotificationRequest } from '@velaros/core/types'

import { systemUtilityTools } from '../../src/main/tools/collections/builtin/SystemUtility.tool'

test('send_system_notification rejects blank titles at schema boundary', () => {
  const tool = systemUtilityTools.send_system_notification

  expect(tool.schema.safeParse({ title: '   ' }).success).toBe(false)
})

test('send_system_notification forwards valid requests to system notification API', async () => {
  const tool = systemUtilityTools.send_system_notification
  const requests: SystemNotificationRequest[] = []

  const result = await tool.execute(
    {
      title: 'Run completed',
      body: 'The background task finished.',
      urgency: 'attention',
    },
    {
      abortSignal: new AbortController().signal,
      system: {
        sendNotification: (request: SystemNotificationRequest) => {
          requests.push(request)
          return { sent: true, suppressedReason: null, message: 'sent' }
        },
      },
    } as any
  )

  expect(result).toEqual({ sent: true, suppressedReason: null, message: 'sent' })
  expect(requests).toEqual([
    {
      source: 'tool',
      title: 'Run completed',
      body: 'The background task finished.',
      urgency: 'attention',
    },
  ])
})

test('send_system_notification returns permission-denied without retry wrapping', async () => {
  const tool = systemUtilityTools.send_system_notification

  const result = await tool.execute(
    {
      title: 'Run completed',
    },
    {
      abortSignal: new AbortController().signal,
      system: {
        sendNotification: () => ({
          sent: false,
          suppressedReason: 'permission-denied',
          message: '系统通知权限未授权。',
        }),
      },
    } as any
  )

  expect(result).toEqual({
    sent: false,
    suppressedReason: 'permission-denied',
    message: '系统通知权限未授权。',
  })
})
