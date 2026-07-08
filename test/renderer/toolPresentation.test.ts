import { expect, test } from 'bun:test'

import { getToolDetailSummary } from '../../src/renderer/src/utils/tool/toolCallSummary.utils'
import { getToolDisplayName } from '../../src/renderer/src/utils/tool/toolPresentation.utils'

test('system notification tool has localized display names', () => {
  expect(getToolDisplayName('send_system_notification', 'zh-CN')).toBe('发送系统通知')
  expect(getToolDisplayName('send_system_notification', 'en-US')).toBe('Send system notification')
})

test('cli connector tool detail summarizes argv input', () => {
  expect(
    getToolDetailSummary(
      {
        args: {
          args: ['api', 'GET', '/open-apis/wiki/v2/spaces'],
          timeout_ms: 60000,
        },
      },
      undefined,
      'zh-CN'
    )
  ).toBe('api GET /open-apis/wiki/v2/spaces')
})

test('cli connector tool detail redacts sensitive argv flag values', () => {
  expect(
    getToolDetailSummary(
      {
        args: {
          args: ['api', 'GET', '/open-apis/example', '--token', 'secret-1', '--client-secret=secret-2'],
        },
      },
      undefined,
      'en-US'
    )
  ).toBe('api GET /open-apis/example --token [redacted] --client-secret=[redacted]')
})
