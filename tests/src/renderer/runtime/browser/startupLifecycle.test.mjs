import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpcAvailable = true
    export const rendererHostPlatform = 'other'
    export function resolveDroppedFilePath() { throw new Error('Unexpected fixture file IO') }
    export const rendererIpc = { app: { reloadWindowIgnoringCache: async () => {} }, browser: {}, chat: {}, settings: {}, system: {} }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key, locale: 'en-US' } }`,
  '@/i18n/core/I18nProvider': `export function I18nProvider({children}) { return children }
    export function StaticI18nProvider({children}) { return children }`,
}
const appModule = /\/src\/renderer\/src\/runtime\/AppRuntime\.tsx(?:\?|$)/u
const previewModule =
  /\/src\/renderer\/src\/features\/browser\/BrowserPreviewWindowPage\.tsx(?:\?|$)/u

test(
  'startup and preview module failures reach the existing boundary without a second unhandled rejection',
  { timeout: 60_000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.route(appModule, (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `throw new Error('app module fixture failure'); export const AppRuntime = () => null`,
        })
      )
      await page.goto(url)
      await page.waitForFunction(() => !!window.startupProof)
      await page.evaluate(() => window.startupProof.mount())
      await page.getByText('app module fixture failure', { exact: true }).waitFor()
      await page.waitForTimeout(30)
      assert.deepEqual(await page.evaluate(() => window.startupProof.unhandled), [])
      assert.equal(
        await page.getByRole('button', { name: 'common.renderErrorReload', exact: true }).count(),
        1
      )

      await page.route(previewModule, (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `throw new Error('preview module fixture failure'); export const BrowserPreviewWindowPage = () => null`,
        })
      )
      await page.goto(`${url}?fixture=preview#/browser-preview?locale=en-US`)
      await page.waitForFunction(() => !!window.startupProof)
      await page.evaluate(() => window.startupProof.mount())
      await page.getByText('preview module fixture failure', { exact: true }).waitFor()
      assert.equal(
        await page.getByRole('button', { name: 'common.renderErrorReload', exact: true }).count(),
        1
      )
      assert.deepEqual(await page.evaluate(() => window.startupProof.unhandled), [])
      assert.deepEqual(errors, [])
    })
  }
)
