/**
 * @test-meta
 * title: 网络 Fetch 安全
 * summary: 工具 · 网络：验证模型可触发 fetch 的 SSRF 地址防护。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  assertSafeHttpFetchUrl,
  isBlockedFetchIpAddress,
} from '../../../main/tools/network/FetchSafety'

test('isBlockedFetchIpAddress blocks internal fetch targets while allowing loopback', () => {
  for (const ip of [
    '169.254.169.254',
    '10.1.2.3',
    '172.16.5.6',
    '192.168.1.1',
    '0.0.0.0',
    'fe80::1',
    'fc00::1',
    '::ffff:10.0.0.1',
    '100.100.100.200',
    '100.64.0.1',
    '::ffff:100.100.100.1',
  ]) {
    assert.equal(isBlockedFetchIpAddress(ip), true, `${ip} should be blocked`)
  }

  for (const ip of ['8.8.8.8', '1.1.1.1', '127.0.0.1', '::1', '93.184.216.34']) {
    assert.equal(isBlockedFetchIpAddress(ip), false, `${ip} should be allowed`)
  }
})

test('assertSafeHttpFetchUrl checks resolved addresses before fetch', async () => {
  await assert.rejects(
    () =>
      assertSafeHttpFetchUrl('http://metadata.example.test/latest', {
        lookupIpAddresses: async () => ['169.254.169.254'],
      }),
    /refusing to fetch internal address metadata\.example\.test/
  )

  await assert.doesNotReject(() =>
    assertSafeHttpFetchUrl('https://example.com/docs', {
      lookupIpAddresses: async () => ['93.184.216.34'],
    })
  )
})

test('assertSafeHttpFetchUrl allows local development loopback targets', async () => {
  await assert.doesNotReject(() =>
    assertSafeHttpFetchUrl('http://localhost:5173/health', {
      lookupIpAddresses: async () => ['127.0.0.1'],
    })
  )
})
