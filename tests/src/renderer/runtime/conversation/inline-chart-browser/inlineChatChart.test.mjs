// 用途：核对模型 JSON 在正文直接绘制，坏数据局部降级。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/conversation/inline-chart-browser/index.html'
const boundaryModules = {
  '@/i18n/core/I18nContext': 'export const useI18n = () => ({ t: (key) => key, locale: "en-US" })',
}

test(
  'chat Markdown renders ECharts inline and leaves the rest of the message usable',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      for (const title of ['Monthly visits', 'Visits over time', 'Share', 'Relationship']) {
        await page
          .getByRole('img', { name: title, exact: true })
          .locator('svg')
          .waitFor({ timeout: 25000 })
      }
      const plot = page.getByRole('img', { name: 'Monthly visits', exact: true })
      await plot.getByText('Feb', { exact: true }).waitFor()
      await page.getByRole('alert').filter({ hasText: 'chat.inlineChartInvalid' }).waitFor()
      await page.getByText('Regular code remains visible', { exact: true }).waitFor()
      await page.getByText('End of report', { exact: true }).waitFor()
      assert.equal(await page.locator('[data-slot="widget"], iframe').count(), 0)

      const originalWidth = await plot.locator('svg').getAttribute('width')
      await page.evaluate(() => {
        document.querySelector('#root').style.width = '480px'
      })
      await page.waitForFunction(
        (width) =>
          document.querySelector('[aria-label="Monthly visits"] svg')?.getAttribute('width') !==
          width,
        originalWidth
      )
      assert.deepEqual(errors, [])
    })
  }
)
