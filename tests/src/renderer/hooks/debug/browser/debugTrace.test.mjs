import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

test(
  'two mounted session diagnostics keep independent stable snapshots',
  { timeout: 30_000 },
  async () => {
    await withRendererBrowser(
      { fixturePath: '/tests/src/renderer/hooks/debug/browser/index.html' },
      async ({ page, url, errors }) => {
        await page.goto(url)
        await page.waitForFunction(() => document.querySelectorAll('output').length === 2)
        await page.evaluate(() => {
          window.debugTraceProof.append('first', 'a')
          window.debugTraceProof.append('second', 'b')
        })
        await page.waitForFunction(
          () =>
            document.querySelector('[data-session="first"]').textContent === 'a' &&
            document.querySelector('[data-session="second"]').textContent === 'b'
        )
        await page.evaluate(() => window.debugTraceProof.enable(false))
        await page.waitForFunction(() =>
          [...document.querySelectorAll('output')].every((output) => !output.textContent)
        )
        await page.evaluate(() => window.debugTraceProof.append('first', 'c'))
        await page.evaluate(() => window.debugTraceProof.enable(true))
        await page.waitForFunction(
          () =>
            document.querySelector('[data-session="first"]').textContent === 'a,c' &&
            document.querySelector('[data-session="second"]').textContent === 'b'
        )
        assert.deepEqual(errors, [])
      }
    )
  }
)
