import { expect, test } from 'bun:test'

import { shouldAdmitRendererIpcPermission } from '../../../src/main/security/RendererIpcAdmission'

test('admits notification permission requests from trusted renderer origins', () => {
  const trustedOrigins = ['http://localhost:5173']

  expect(
    shouldAdmitRendererIpcPermission(
      {
        permission: 'notifications',
        requestingUrl: 'http://localhost:5173/settings?tab=permissions',
      },
      { trustedOrigins }
    )
  ).toBe(true)
})

test('rejects notification permission requests from untrusted origins', () => {
  expect(
    shouldAdmitRendererIpcPermission(
      {
        permission: 'notifications',
        requestingUrl: 'https://example.com',
      },
      { trustedOrigins: ['http://localhost:5173'] }
    )
  ).toBe(false)
})
