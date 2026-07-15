import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros/core/error'

import { httpClient } from '../../../../../src/main/storage/core/HttpClient'

void describe('HttpClient Cloud error envelopes', () => {
  void test('preserves the offline-seat rejection code for the global login notice', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'DESKTOP_OFFLINE_SEAT_OCCUPIED',
            message: '另一台设备仍持有有效离线授权。',
          },
        }),
        { status: 409, statusText: 'Conflict' }
      )
    try {
      await assert.rejects(
        httpClient.postJson('https://cloud.example.com/v1/auth/password/session'),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === 'DESKTOP_OFFLINE_SEAT_OCCUPIED' &&
          error.message === '另一台设备仍持有有效离线授权。'
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
