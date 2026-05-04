import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatBrowserAddressLabel,
  normalizeBrowserDisplayUrl,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '../../../renderer/src/utils/browserAddress.utils'

test('browser address label ignores placeholder pages before formatting', () => {
  assert.equal(normalizeBrowserDisplayUrl('about:blank'), null)
  assert.equal(formatBrowserAddressLabel('about:blank', 'Browser'), 'Browser')
  assert.equal(resolveBrowserAddressUrl('about:blank', 'https://example.com/path'), 'https://example.com/path')
  assert.equal(
    formatBrowserAddressLabel(resolveBrowserAddressUrl('about:blank', 'https://example.com/path'), 'Browser'),
    'example.com'
  )
})

test('browser address label never exposes opaque URL origins as null', () => {
  assert.equal(formatBrowserAddressLabel('file:///tmp/index.html', 'Browser'), 'file:///tmp/index.html')
  assert.equal(formatBrowserAddressLabel('null', 'Browser'), 'Browser')
})

test('browser navigation input accepts web addresses and rejects non-web values', () => {
  assert.equal(resolveBrowserNavigationInput('example.com/path'), 'https://example.com/path')
  assert.equal(resolveBrowserNavigationInput('localhost:3000'), 'https://localhost:3000/')
  assert.equal(resolveBrowserNavigationInput('https://example.com/a b'), 'https://example.com/a%20b')
  assert.equal(resolveBrowserNavigationInput('ftp://example.com'), null)
  assert.equal(resolveBrowserNavigationInput('about:blank'), null)
  assert.equal(resolveBrowserNavigationInput('not a url'), null)
})
