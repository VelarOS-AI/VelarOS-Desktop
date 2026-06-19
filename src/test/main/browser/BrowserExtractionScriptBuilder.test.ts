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

test('extraction scripts resolve css and xpath selectors through one scoped helper', () => {
  const contentScript = builder.buildPageContentExtractionScript({
    format: 'markdown',
    selector: '//main',
    maxChars: 1000,
  })
  const tableScript = builder.buildTableExtractionScript({
    selector: 'xpath=//table[@data-testid="orders"]',
    tableIndex: 0,
    maxRows: 20,
  })
  const listScript = builder.buildListExtractionScript({
    selector: 'xpath=//section[@data-testid="results"]//article',
    maxItems: 10,
  })

  for (const script of [contentScript, tableScript, listScript]) {
    assert.match(script, /resolveScopedSelector/)
    assert.match(script, /document\.evaluate/)
    assert.doesNotMatch(script, /querySelector(?:All)?\(payload\.selector\)/)
  }
})

test('content extraction script removes ignored selector subtrees from a cloned root', () => {
  const script = builder.buildPageContentExtractionScript({
    format: 'markdown',
    selector: 'main',
    ignoreSelectors: ['nav', '.cookie-banner', 'xpath=//aside'],
    maxChars: 1000,
  })

  assert.match(script, /ignoreSelectors/)
  assert.match(script, /cloneNode\(true\)/)
  assert.match(script, /removeIgnoredSubtrees/)
  assert.match(script, /resolveScopedSelector\(selector, undefined, clone\)/)
})

test('buildPageResourcesScript includes iframe toggle', () => {
  const script = builder.buildPageResourcesScript({ limit: 50, includeIframes: true })
  assert.match(script, /includeIframes/)
  assert.match(script, /iframe/)
  assert.match(script, /resourceOrigins/)
  assert.match(script, /crossOrigin/)
  assert.match(script, /sameOrigin/)
})
