/**
 * @test-meta
 * title: 地址工具函数
 * summary: 渲染层 · 工具函数工具函数：地址的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  areBrowserSiteUrlsEquivalent,
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  normalizeBrowserDisplayUrl,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '../../../renderer/src/utils/browser/browserAddress.utils'

test('browser address label ignores placeholder pages before formatting', () => {
  assert.equal(normalizeBrowserDisplayUrl('about:blank'), undefined)
  assert.equal(normalizeBrowserDisplayUrl('chrome-error://chromewebdata/'), undefined)
  assert.equal(formatBrowserAddressLabel('about:blank', 'Browser'), 'Browser')
  assert.equal(
    resolveBrowserAddressUrl('about:blank', 'https://example.com/path'),
    'https://example.com/path'
  )
  assert.equal(
    formatBrowserAddressLabel(
      resolveBrowserAddressUrl('about:blank', 'https://example.com/path'),
      'Browser'
    ),
    'example.com'
  )
})

test('browser address label never exposes opaque URL origins as null', () => {
  assert.equal(formatBrowserAddressLabel('file:///tmp/index.html', 'Browser'), '/tmp/index.html')
  assert.equal(
    formatBrowserAddressLabel('file:///Users/mac/My%20Page.html', 'Browser'),
    '/Users/mac/My Page.html'
  )
  assert.equal(formatBrowserAddressLabel('null', 'Browser'), 'Browser')
})

test('browser navigation input accepts page addresses and rejects unsupported values', () => {
  assert.equal(resolveBrowserNavigationInput('example.com/path'), 'https://example.com/path')
  assert.equal(resolveBrowserNavigationInput('localhost:3000'), 'http://localhost:3000/')
  assert.equal(resolveBrowserNavigationInput('[::1]:3000'), 'http://[::1]:3000/')
  assert.equal(
    resolveBrowserNavigationInput('https://example.com/a b'),
    'https://example.com/a%20b'
  )
  assert.equal(resolveBrowserNavigationInput('file:///tmp/index.html'), 'file:///tmp/index.html')
  assert.equal(resolveBrowserNavigationInput('ftp://example.com'), undefined)
  assert.equal(resolveBrowserNavigationInput('about:blank'), undefined)
  assert.equal(resolveBrowserNavigationInput('not a url'), undefined)
})

test('browser site key groups addresses by primary site', () => {
  assert.equal(
    getBrowserSiteKey('https://docs.openai.com/guides?section=quickstart'),
    'site://openai.com'
  )
  assert.equal(getBrowserSiteKey('https://shop.example.co.uk/products'), 'site://example.co.uk')
  assert.equal(getBrowserSiteKey('localhost:3000'), 'local://localhost:3000')
  assert.equal(getBrowserSiteKey('[::1]:3000'), 'local://[::1]:3000')
  assert.equal(
    areBrowserSiteUrlsEquivalent('localhost:3000', 'https://localhost:3000/anything'),
    true
  )
  assert.equal(
    areBrowserSiteUrlsEquivalent(
      'https://search.bilibili.com/all?keyword=test',
      'https://www.bilibili.com/video/BV1'
    ),
    true
  )
  assert.equal(
    areBrowserSiteUrlsEquivalent('https://docs.openai.com', 'https://example.org'),
    false
  )
})
