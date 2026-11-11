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
  // RootRuntime 使用相对路径导入配置 Provider；按实际导入边界替换，避免挂载真实配置订阅。
  '../hooks/app/provider/AppConfigProvider': `export function AppConfigProvider({children}) { return children }`,
}
const appModule = /\/src\/renderer\/src\/runtime\/AppRuntime\.tsx(?:\?|$)/u
const browserModule = /\/src\/renderer\/src\/features\/browser\/BrowserWindowPage\.tsx(?:\?|$)/u

test(
  'startup and browser module failures reach the existing boundary without a second unhandled rejection',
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

      await page.route(browserModule, (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `throw new Error('browser module fixture failure'); export const BrowserWindowPage = () => null`,
        })
      )
      await page.goto(`${url}?fixture=browser#/browser?sessionId=s1`)
      await page.waitForFunction(() => !!window.startupProof)
      await page.evaluate(() => window.startupProof.mount())
      await page.getByText('browser module fixture failure', { exact: true }).waitFor()
      assert.equal(
        await page.getByRole('button', { name: 'common.renderErrorReload', exact: true }).count(),
        1
      )
      assert.deepEqual(await page.evaluate(() => window.startupProof.unhandled), [])
      assert.deepEqual(errors, [])
    })
  }
)
