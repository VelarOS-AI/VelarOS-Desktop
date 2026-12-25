// 验证本地评测定位原始回合、比较筛选、日志与中英文窄栏。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

test('debug inspector follows evidence to a single lazy turn and keeps log filters local', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/components/debug/panel/browser/inspector.html',
      boundaryModules: {
        '@/ipc': 'export const rendererIpc={chat:{getDebugTrace:p=>window.loadDebugDetail(p)}}',
      },
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 900, height: 840 })
      await page.goto(url)
      const tab = (id) => page.locator('#debug-tab-' + id)
      const panel = page.getByRole('tabpanel')
      const text = (label) => page.getByText(label, { exact: true })
      const button = (name) => page.getByRole('button', { name, exact: true })
      const fit = async () => {
        const overflow = await panel.evaluate((node) => [
          node.clientWidth,
          node.scrollWidth,
          node.closest('aside').clientWidth,
          node.closest('aside').scrollWidth,
        ])
        assert.ok(
          overflow[1] <= overflow[0] + 1 &&
            overflow[3] <= overflow[2] + 1 &&
            overflow[0] <= overflow[2],
          JSON.stringify(overflow)
        )
      }
      await text('工具调用失败 · 第 2 回合').waitFor({ timeout: 6000 })
      const capture = async (name) => {
        if (process.env.DEBUG_INSPECTOR_PREVIEW)
          await page
            .locator('aside')
            .screenshot({ path: process.env.DEBUG_INSPECTOR_PREVIEW + '/' + name + '.png' })
      }
      await capture('evaluation-local')
      await fit()
      assert.equal(await page.evaluate(() => window.inspector.requests.length), 0)
      await button('运行对比').click()
      await page.getByRole('checkbox').check()
      assert.equal(await panel.locator('article').count(), 1)
      await page.getByRole('searchbox').fill('claude')
      await text('没有符合当前筛选条件的运行。').waitFor()
      await page.getByRole('searchbox').fill('')
      await panel.locator('article button').click()
      await text('工具调用失败 · 第 2 回合').click()
      await text('Local detail 5').waitFor({ timeout: 4000 })
      assert.deepEqual(
        await page.evaluate(() => window.inspector.requests.map((item) => item.detailSequence)),
        [5]
      )
      await fit()
      await panel.locator('details[open]>summary').first().click()
      await tab('evaluation').click()
      await tab('turns').click()
      assert.equal(await panel.locator('h3').count(), 2)
      await capture('turns-local')
      await tab('turns').press('ArrowRight')
      await page.locator('#debug-tabpanel-ipc').waitFor()
      await button('仅异常').click()
      assert.equal(await panel.locator('details').count(), 1)
      await page.getByTitle('browser.navigate').click()
      await text('Navigation timeout').waitFor()
      await capture('ipc-local')
      await tab('console').click()
      await page.getByRole('searchbox').fill('scheduled')
      assert.equal(await panel.locator('pre').count(), 1)
      await text('Retry scheduled').waitFor()
      await tab('evaluation').click()
      await page.evaluate(() => {
        window.inspector.setLocale('en-US')
        window.inspector.setWidth(280)
        window.inspector.setExtra(true)
      })
      await button('Compare runs').waitFor()
      await capture('narrow-local')
      await fit()
      await button('Compare runs').click()
      await fit()
      await page.evaluate(() => window.inspector.setWidth(720))
      await page.waitForFunction(() => document.querySelector('aside').clientWidth > 700)
      await fit()
      await page.evaluate(() => window.inspector.setExtra(false))
      await page.getByText('openai/gpt-5.5', { exact: true }).waitFor()
      await capture('compare-local')
      assert.deepEqual(errors, [])
    }
  )
})
