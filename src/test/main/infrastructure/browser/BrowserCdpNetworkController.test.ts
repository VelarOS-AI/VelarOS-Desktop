/**
 * @test-meta
 * title: CDP 网络控制器共享逻辑
 * summary: 主进程 · 浏览器基础设施：嵌入式 webview 与外部 CDP 共用的网络记账/详情读取/Fetch 拦截。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserCdpNetworkController, type CdpSend } from '@velaros/browser-runtime'
import type { BrowserPageDiagnosticEntry } from '@velaros/core/types'

function createHarness(responses: Record<string, unknown> = {}) {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const diagnostics: BrowserPageDiagnosticEntry[] = []
  const send: CdpSend = async (method, params) => {
    calls.push({ method, params })
    return responses[method]
  }
  const controller = new BrowserCdpNetworkController({
    send,
    appendDiagnostic: (entry) => diagnostics.push(entry),
    getCurrentUrl: () => 'https://example.com/',
    getNetworkThrottling: () => 'none',
  })
  return { calls, diagnostics, controller }
}

test('records a request lifecycle and reads back structured details', async () => {
  const { controller, diagnostics } = createHarness()
  controller.handleCdpEvent('Network.requestWillBeSent', {
    requestId: 'r1',
    type: 'XHR',
    request: {
      method: 'GET',
      url: 'https://api.example.com/data',
      headers: { accept: 'application/json' },
    },
    timestamp: 1000,
    wallTime: 1_700_000_000,
  })
  controller.handleCdpEvent('Network.responseReceived', {
    requestId: 'r1',
    type: 'XHR',
    response: {
      status: 200,
      statusText: 'OK',
      url: 'https://api.example.com/data',
      mimeType: 'application/json',
      headers: { 'content-type': 'application/json' },
    },
  })
  controller.handleCdpEvent('Network.loadingFinished', {
    requestId: 'r1',
    encodedDataLength: 512,
    timestamp: 1001,
  })

  const details = await controller.readNetworkRequestDetails({ requestId: 'r1' })
  assert.equal(details.request.method, 'GET')
  assert.equal(details.request.url, 'https://api.example.com/data')
  assert.equal(details.response?.status, 200)
  assert.equal(details.response?.encodedDataLength, 512)
  // (1001 - 1000) 秒 → 1000ms
  assert.equal(details.durationMs, 1000)
  const networkDiag = diagnostics.find((entry) => entry.kind === 'network')
  assert.ok(networkDiag)
  assert.match(networkDiag!.message, /GET 200/)
})

test('readNetworkRequestDetails throws NOT_FOUND for unknown requestId', async () => {
  const { controller } = createHarness()
  await assert.rejects(
    () => controller.readNetworkRequestDetails({ requestId: 'missing' }),
    /不存在/
  )
})

test('configureNetwork sets offline and enables Fetch for mock responses', async () => {
  const { controller, calls } = createHarness()
  const state = await controller.configureNetwork({
    offline: true,
    mockResponses: [
      {
        urlPattern: 'https://api.example.com/*',
        status: 201,
        contentType: 'application/json',
        body: '{"ok":true}',
      },
    ],
  })

  assert.equal(state.offline, true)
  assert.equal(state.mockResponses.length, 1)
  const methods = calls.map((call) => call.method)
  const netCall = calls.find((call) => call.method === 'Network.emulateNetworkConditions')
  assert.equal(netCall?.params?.offline, true)
  assert.ok(methods.includes('Fetch.enable'))
})

test('readNetworkResponseBody truncates to maxChars and reports lengths', async () => {
  const { controller } = createHarness({
    'Network.getResponseBody': { body: 'x'.repeat(100), base64Encoded: false },
  })
  const result = await controller.readNetworkResponseBody({ requestId: 'r1', maxChars: 10 })
  assert.equal(result.returnedChars, 10)
  assert.equal(result.bodyLength, 100)
  assert.equal(result.bodyTruncated, true)
})

test('Fetch.requestPaused fulfills mocked, fails blocked, continues others', async () => {
  const { controller, calls } = createHarness()
  await controller.configureNetwork({
    mockResponses: [
      {
        urlPattern: 'https://mock.example.com/*',
        status: 200,
        contentType: 'application/json',
        body: '{}',
      },
    ],
    blockedURLPatterns: ['https://blocked.example.com/*'],
  })

  controller.handleCdpEvent('Fetch.requestPaused', {
    requestId: 'f1',
    resourceType: 'XHR',
    request: { url: 'https://mock.example.com/x' },
  })
  controller.handleCdpEvent('Fetch.requestPaused', {
    requestId: 'f2',
    resourceType: 'XHR',
    request: { url: 'https://blocked.example.com/y' },
  })
  controller.handleCdpEvent('Fetch.requestPaused', {
    requestId: 'f3',
    resourceType: 'XHR',
    request: { url: 'https://other.example.com/z' },
  })
  await new Promise((resolve) => setTimeout(resolve, 0))

  const methods = calls.map((call) => call.method)
  assert.ok(methods.includes('Fetch.fulfillRequest'))
  assert.ok(methods.includes('Fetch.failRequest'))
  assert.ok(methods.includes('Fetch.continueRequest'))
})
