import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import { httpClient } from '../../../../../apps/desktop/src/main/storage/core/HttpClient'

void describe('HttpClient Cloud error envelopes', () => {
  void test('preserves a replaced Desktop session as a distinct authentication error', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: '此账号已在另一台设备登录。',
            details: { reason: 'desktop_session_replaced' },
          },
        }),
        { status: 401, statusText: 'Unauthorized' }
      )
    try {
      await assert.rejects(
        httpClient.postJson('https://cloud.example.com/v1/auth/password/session'),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === 'SESSION_REPLACED' &&
          error.message === '此账号已在另一台设备登录。' &&
          error.context.reason === 'desktop_session_replaced'
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  void test('preserves a manually revoked Desktop device as a distinct authentication error', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: '此设备已从账号中下线。',
            details: { reason: 'desktop_device_revoked' },
          },
        }),
        { status: 401, statusText: 'Unauthorized' }
      )
    try {
      await assert.rejects(
        httpClient.postJson('https://cloud.example.com/v1/account/usage'),
        (error: unknown) =>
          error instanceof AppError &&
          error.code === 'DEVICE_REVOKED' &&
          error.context.reason === 'desktop_device_revoked'
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  void test('preserves a Desktop device-capacity conflict for the sign-in dialog', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'DESKTOP_OFFLINE_SEAT_OCCUPIED',
            message: '当前账号的登录设备已达上限。',
            details: { maxDevices: 1, occupiedDevices: [] },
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
          error.context.maxDevices === 1
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
