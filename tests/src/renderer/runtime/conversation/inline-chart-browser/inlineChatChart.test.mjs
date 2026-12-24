// 用途：核对模型 JSON 在正文直接绘制，坏数据局部降级。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/conversation/inline-chart-browser/index.html'
const boundaryModules = {
  '@/components/chat/conversation/ChatForkButton': 'export const ChatForkButton = () => null',
  '@/components/chat/conversation/ChatForwardButton': 'export const ChatForwardButton = () => null',

  '@/ipc': `import {createFeatureCatalog} from '/tests/src/renderer/fixtures/featureCatalog.js'
    const catalog = createFeatureCatalog()
    window.setCharts = enabled => catalog.publish([{id:'visualization', installed:true, enabled}], {kind:'activation',id:'visualization',enabled})
    export const rendererIpcAvailable = false, rendererHostPlatform = 'other'
    export function resolveDroppedFilePath() { throw Error('Unexpected file drop') }
    export const rendererIpc = {settings: catalog}`,

  '@/i18n/core/I18nContext': 'export const useI18n = () => ({ t: (key) => key, locale: "en-US" })',
}

test('chat Markdown renders ECharts inline and leaves the rest of the message usable', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    const charts = []
    page.on('request', (request) => {
      if (request.url().includes('/InlineChatChart.tsx')) charts.push(request.url())
    })
    await page.goto(url)
    const mermaidSource = page.locator('pre code').filter({ hasText: 'graph TD' })
    const chartSource = page.locator('pre code').filter({ hasText: 'Monthly visits' })
    await mermaidSource.first().waitFor()
    await chartSource.first().waitFor()
    assert.equal(await page.getByRole('img', { name: 'Monthly visits' }).count(), 0)
    assert.deepEqual(charts, [])
    await page.evaluate(() => window.setCharts(true))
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
    assert.ok(charts.length > 0)
    await page.evaluate(() => window.setCharts(false))
    await plot.waitFor({ state: 'detached' })
    await chartSource.first().waitFor()
    await mermaidSource.first().waitFor()
    assert.deepEqual(errors, [])
  })
})
