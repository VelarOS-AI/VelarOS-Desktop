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
      await text('回复被拒 · 第 2 回合').waitFor({ timeout: 6000 })
      const capture = async (name) => {
        if (process.env.DEBUG_INSPECTOR_PREVIEW)
          await page
            .locator('aside')
            .screenshot({ path: process.env.DEBUG_INSPECTOR_PREVIEW + '/' + name + '.png' })
      }
      await text('模块方法调用次数').waitFor()
      await text('输入 Token 缓存命中率').waitFor()
      assert.equal(await page.getByText('工具调用失败').count(), 0)
      assert.equal(await page.getByText('请求缓存命中率').count(), 0)
      await text('velaros:browser').waitFor()
      assert.equal(await text('exec 派发').count(), 0)
      assert.equal(await page.getByText('No reason was recorded.', { exact: false }).count(), 0)
      await capture('evaluation-local')
      await page.evaluate(() => window.inspector.setWidth(560))
      await page.waitForFunction(() => document.querySelector('aside').clientWidth > 550)
      await page.evaluate(() => window.inspector.setExtra(true))
      await text('55,420,736').waitFor({ timeout: 3000 })
      const picker = page.locator('#debug-evaluation-run')
      await picker.filter({ hasText: '第 4 次运行' }).waitFor({ timeout: 4000 })
      await capture('evaluation-wide')
      assert.equal(await page.locator('aside [data-slot="select-trigger"]').count(), 1)
      await picker.click()
      const options = page.getByRole('option')
      await options.nth(3).waitFor({ timeout: 3000 })
      assert.deepEqual(
        (await options.allTextContents()).map((text) => text.slice(0, 6)),
        ['第 4 次运', '第 3 次运', '第 2 次运', '第 1 次运']
      )
      if (process.env.DEBUG_INSPECTOR_PREVIEW) {
        await page.mouse.move(520, 420)
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => {}))
          )
        )
        await page.screenshot({
          path: process.env.DEBUG_INSPECTOR_PREVIEW + '/scope.png',
          clip: { x: 0, y: 0, width: 560, height: 700 },
          animations: 'disabled',
        })
      }
      await options.nth(3).click()
      await text('older/model').waitFor({ timeout: 3000 })
      await tab('turns').click()
      assert.equal(await panel.locator('article').count(), 1)
      await panel.locator('article summary').click()
      await text('old-proof').waitFor({ timeout: 3000 })
      await picker.click()
      await options.nth(2).click()
      await panel.locator('article summary').click()
      await text('raw-reply-proof').waitFor({ timeout: 3000 })
      assert.equal(await page.evaluate(() => window.inspector.requests.at(-1).branch), 'child')
      await picker.click()
      await options.nth(0).click()
      await panel.locator('article summary').first().click()
      await text('raw-reply-proof').waitFor({ timeout: 3000 })
      assert.equal(await page.evaluate(() => window.inspector.requests.at(-1).contextId), 'beta')
      await tab('evaluation').click()
      await page.evaluate(() => {
        window.inspector.requests.length = 0
        window.inspector.setExtra(false)
      })
      await fit()
      await text('velaros:browser').click()
      assert.equal(await text('open').isVisible(), false)
      await text('velaros:browser').click()
      await text('open').waitFor()
      await page.evaluate(() => window.inspector.setWidth(360))
      await fit()
      assert.equal(await page.evaluate(() => window.inspector.requests.length), 0)
      await text('更多统计').click()
      for (const label of [
        '执行失败',
        '独立执行数',
        '执行成功率',
        '证据缺口',
        'script-failure-detail',
        'missing record',
      ]) {
        assert.equal(await panel.getByText(label, { exact: false }).count(), 0)
      }
      await panel
        .locator('summary')
        .filter({ hasText: '辅助模型 · 当前任务' })
        .waitFor({ timeout: 4000 })
      assert.deepEqual(await page.evaluate(() => window.inspector.requests), [
        { sessionId: 'local', contextId: 'current', auxiliaryOnly: true },
      ])
      await text('更多统计').click()
      await button('运行对比').click()
      assert.equal(await text('执行失败').count(), 0)
      await page.getByRole('checkbox').check()
      assert.equal(await panel.locator('article').count(), 1)
      await page.getByRole('searchbox').fill('claude')
      await text('没有符合当前筛选条件的运行。').waitFor()
      await page.getByRole('searchbox').fill('')
      await panel.locator('article button').click()
      await text('回复被拒 · 第 2 回合').click()
      await text('Local detail 5').waitFor({ timeout: 4000 })
      await text('raw-reply-proof').waitFor()
      assert.equal(await text('hidden gap').count(), 0)
      assert.equal(await page.getByText('请求正文不重复归档').count(), 0)
      await text('模型请求原文').click()
      await panel.locator('pre').filter({ hasText: 'request-proof' }).waitFor()
      await text('模型请求原文').click()
      assert.deepEqual(
        await page.evaluate(() =>
          window.inspector.requests
            .filter((item) => !item.auxiliaryOnly)
            .map((item) => item.detailSequence)
        ),
        [5]
      )
      await fit()
      await panel.locator('details[open]>summary').first().click()
      await tab('evaluation').click()
      await tab('turns').click()
      assert.equal(await panel.locator('article').count(), 4)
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
      await picker.filter({ hasText: 'Run 4' }).waitFor({ timeout: 4000 })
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
