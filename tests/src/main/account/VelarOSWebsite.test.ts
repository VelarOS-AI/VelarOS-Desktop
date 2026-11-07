import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  accountMarketToWebsiteMarket,
  resolveVelarOSWebsiteOrigin,
} from '../../../../src/shared/VelarOSOfficialWebsite'

void describe('VelarOS official website routing', () => {
  void test('never exposes a Cloud source IP as the public website', () => {
    assert.equal(
      resolveVelarOSWebsiteOrigin({
        market: 'cn',
        configuredOrigin: 'https://velaros.cn',
        routedOrigin: 'https://8.152.209.233',
      }),
      'https://velaros.cn'
    )
  })

  void test('keeps Chinese and international account sources on their own domains', () => {
    assert.equal(accountMarketToWebsiteMarket('cn'), 'cn')
    assert.equal(accountMarketToWebsiteMarket('en'), 'global')
    assert.equal(
      resolveVelarOSWebsiteOrigin({
        market: 'global',
        configuredOrigin: 'https://velaros.cn',
      }),
      'https://global.velaros.cn'
    )
  })

  void test('preserves localhost and controlled custom deployment origins', () => {
    assert.equal(
      resolveVelarOSWebsiteOrigin({
        market: 'cn',
        configuredOrigin: 'http://[::1]:4173/path',
      }),
      'http://[::1]:4173'
    )
    assert.equal(
      resolveVelarOSWebsiteOrigin({
        market: 'cn',
        configuredOrigin: 'http://localhost:4173',
      }),
      'http://localhost:4173'
    )
    assert.equal(
      resolveVelarOSWebsiteOrigin({
        market: 'global',
        configuredOrigin: 'https://staging.example.com',
      }),
      'https://staging.example.com'
    )
  })
})
