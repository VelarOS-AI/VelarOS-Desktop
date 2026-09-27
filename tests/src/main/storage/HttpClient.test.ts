import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import { createHttpClient } from '../../../../src/main/infrastructure/network/HttpClient'

void describe('HttpClientApi Cloud error envelopes', () => {
  void test('preserves a replaced Desktop session as a distinct authentication error', async () => {
    const httpClient = createHttpClient(
      async () =>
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
    )
    await assert.rejects(
      httpClient.postJson('https://cloud.example.com/v1/auth/password/session'),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'SESSION_REPLACED' &&
        error.message === '此账号已在另一台设备登录。' &&
        error.context.reason === 'desktop_session_replaced'
    )
  })

  void test('preserves a manually revoked Desktop device as a distinct authentication error', async () => {
    const httpClient = createHttpClient(
      async () =>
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
    )
    await assert.rejects(
      httpClient.postJson('https://cloud.example.com/v1/account/usage'),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'DEVICE_REVOKED' &&
        error.context.reason === 'desktop_device_revoked'
    )
  })
})

void test('JSON request headers honor caller overrides without duplicate values', async () => {
  const http = createHttpClient(async (url, init) => {
    assert.equal(url, 'https://cloud.example.com/request')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.body, '{"input":1}')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('accept'), 'application/vnd.test+json')
    assert.equal(headers.get('content-type'), 'application/custom+json')
    return new Response('{"ok":true}')
  })
  assert.deepEqual(
    await http.postJson('https://cloud.example.com/request', {
      body: { input: 1 },
      headers: { accept: 'application/vnd.test+json', 'content-type': 'application/custom+json' },
    }),
    { ok: true }
  )
})

for (const status of [200, 401, 503]) {
  void test(`body timeout remains TIMEOUT for HTTP ${status}`, async () => {
    let requestSignal: AbortSignal | null | undefined
    const http = createHttpClient(async (_url, init) => {
      requestSignal = init?.signal
      return new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), {
              once: true,
            })
          },
        }),
        { status }
      )
    })
    await assert.rejects(
      http.requestJson({
        url: 'https://cloud.example.com/stalled',
        timeoutMs: 15,
        errorContext: '测试',
      }),
      (error: unknown) =>
        error instanceof AppError && error.code === 'TIMEOUT' && error.message === '测试 请求超时'
    )
    assert.equal(requestSignal?.aborted, true)
  })
}

void test('HTTP failures preserve authentication handling and bounded text details', async () => {
  await assert.rejects(
    createHttpClient(async () => new Response('expired', { status: 401 })).requestJson({
      url: 'https://cloud.example.com/auth',
    }),
    (error: unknown) => error instanceof AppError && error.code === 'AUTH'
  )
  await assert.rejects(
    createHttpClient(async () => new Response('x'.repeat(400), { status: 503 })).requestJson({
      url: 'https://cloud.example.com/error',
    }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'NETWORK' &&
      error.message.endsWith('x'.repeat(200)) &&
      !error.message.includes('x'.repeat(201))
  )
  await assert.rejects(
    createHttpClient(async () => new Response('not-json')).requestJson({
      url: 'https://cloud.example.com/malformed',
    }),
    (error: unknown) => error instanceof AppError && error.code === 'NETWORK'
  )
})

void test('a request cancelled before starting never invokes Fetch', async () => {
  const controller = new AbortController()
  const reason = new Error('application closed')
  controller.abort(reason)
  const http = createHttpClient(async () => assert.fail('cancelled request reached Fetch'))
  await assert.rejects(
    http.requestJson({ url: 'https://cloud.example.com/cancelled', signal: controller.signal }),
    (error) => error === reason
  )
})

for (const status of [200, 401, 503]) {
  void test(`caller cancellation covers the response body and preserves its reason for HTTP ${status}`, async () => {
    const controller = new AbortController()
    const entered = Promise.withResolvers<void>()
    const reason = new Error('consent synchronization stopped')
    let aborted = false
    const http = createHttpClient(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start(stream) {
              init!.signal!.addEventListener(
                'abort',
                () => {
                  aborted = true
                  stream.error(init!.signal!.reason)
                },
                { once: true }
              )
              entered.resolve()
            },
          }),
          { status }
        )
    )
    const request = http.requestJson({
      url: 'https://cloud.example.com/stalled',
      signal: controller.signal,
    })
    const rejected = assert.rejects(request, (error) => error === reason)
    await entered.promise
    controller.abort(reason)
    await rejected
    assert.equal(aborted, true)
  })
}
