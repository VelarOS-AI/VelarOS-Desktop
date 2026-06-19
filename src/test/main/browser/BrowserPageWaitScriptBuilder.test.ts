/**
 * @test-meta
 * title: 浏览器等待脚本
 * summary: browser-runtime 页面等待脚本构造。
 * area: browser
 */
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import { test } from 'bun:test'

import { BrowserPageScriptBuilder } from '@velaros/browser-runtime'

const builder = new BrowserPageScriptBuilder()

async function runPageWaitScript(
  script: string,
  url: string,
  overrides: {
    window?: Record<string, unknown>
    document?: Record<string, unknown>
  } = {}
): Promise<Record<string, unknown>> {
  const document = overrides.document ?? {}
  Object.assign(document, {
    readyState: document.readyState ?? 'complete',
    addEventListener: document.addEventListener ?? (() => undefined),
    removeEventListener: document.removeEventListener ?? (() => undefined),
  })
  const window = overrides.window ?? {}
  Object.assign(window, {
    addEventListener: window.addEventListener ?? (() => undefined),
    removeEventListener: window.removeEventListener ?? (() => undefined),
  })
  const location = { href: url }
  return (await runInNewContext(script, {
    document,
    window,
    location,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  })) as Record<string, unknown>
}

test('page wait script supports timeout and load-state waits without Playwright', () => {
  const script = builder.buildPageWaitScript({
    durationMs: 250,
    loadState: 'domcontentloaded',
    timeoutMs: 1000,
  })

  assert.match(script, /DOMContentLoaded/)
  assert.match(script, /readyState/)
  assert.match(script, /setTimeout/)
  assert.match(script, /timedOut/)
  assert.doesNotMatch(script, /waitForLoadState|playwright/i)
})

test('page wait script supports URL pattern waits without Playwright', () => {
  const script = builder.buildPageWaitScript({
    timeoutMs: 1000,
    urlPattern: '*/settings*',
  })

  assert.match(script, /urlPattern/)
  assert.match(script, /matchesUrl/)
  assert.match(script, /location\.href/)
  assert.match(script, /matched/)
  assert.doesNotMatch(script, /waitForURL|playwright/i)
})

test('page wait script reports URL pattern matches', async () => {
  const result = await runPageWaitScript(
    builder.buildPageWaitScript({
      timeoutMs: 1000,
      urlPattern: '*/settings*',
    }),
    'https://example.com/account/settings/profile'
  )

  assert.equal(result.url, 'https://example.com/account/settings/profile')
  assert.equal(result.urlPattern, '*/settings*')
  assert.equal(result.matched, true)
  assert.equal(result.timedOut, false)
})

test('page wait script polls function expressions until truthy', async () => {
  const pageWindow = { __ready: false }
  setTimeout(() => {
    pageWindow.__ready = true
  }, 20)

  const result = await runPageWaitScript(
    builder.buildPageWaitScript({
      functionExpression: 'window.__ready === true',
      timeoutMs: 1000,
    }),
    'https://example.com/loading',
    { window: pageWindow }
  )

  assert.equal(result.functionExpression, 'window.__ready === true')
  assert.equal(result.functionResult, true)
  assert.equal(result.matched, true)
  assert.equal(result.timedOut, false)
})

test('page wait script polls body text until present', async () => {
  const pageDocument = {
    body: {
      innerText: 'Loading',
    },
  }
  setTimeout(() => {
    pageDocument.body.innerText = 'Loaded profile'
  }, 20)

  const result = await runPageWaitScript(
    builder.buildPageWaitScript({
      text: 'Loaded profile',
      timeoutMs: 1000,
    }),
    'https://example.com/profile',
    { document: pageDocument }
  )

  assert.equal(result.text, 'Loaded profile')
  assert.equal(result.matched, true)
  assert.equal(result.timedOut, false)
})
