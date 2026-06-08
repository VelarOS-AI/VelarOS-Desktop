/**
 * @test-meta
 * title: 浏览器提取脚本
 * summary: browser-runtime 页面内容/资源枚举脚本构造。
 * area: browser
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserExtractionScriptBuilder } from '@velaros/browser-runtime'

const builder = new BrowserExtractionScriptBuilder()

test('buildPageContentExtractionScript returns executable script with format payload', () => {
  const script = builder.buildPageContentExtractionScript({
    format: 'markdown',
    maxChars: 1000,
  })
  assert.match(script, /format.*markdown/)
  assert.match(script, /maxChars.*1000/)
})

test('buildPageResourcesScript includes iframe toggle', () => {
  const script = builder.buildPageResourcesScript({ limit: 50, includeIframes: true })
  assert.match(script, /includeIframes/)
  assert.match(script, /iframe/)
})
