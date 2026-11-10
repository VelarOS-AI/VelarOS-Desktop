// 用途：浏览器原工作台保留独立网页、联动聊天、拖拽和弹出窗口，外围网页执行使用受控边界。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/browser/manual-layout-browser/index.html'
const boundaryModules = {
  '@/hooks/app/provider/AppConfigProvider': `export function useAppConfig() {
    return { browser: { config: { searchEngine: 'google' }, issue: null } }
  }`,
}

test(
  '普通浏览器工作台保留网页与联动聊天、布局切换、侧栏拖拽和独立聊天窗口',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(url)
        const webpage = page.getByRole('article', { name: '测试网页内容', exact: true })
        const linkedChat = page.getByRole('region', { name: '联动对话内容', exact: true })
        await webpage.waitFor()
        await linkedChat.waitFor()
        await page.getByRole('textbox', { name: '浏览器地址', exact: true }).waitFor()

        await page.getByRole('button', { name: '刷新', exact: true }).click()
        assert.equal(
          await page.evaluate(() =>
            window.browserLayoutProof.calls.some(
              (call) => call[0] === 'navigate' && call[1] === 'reload'
            )
          ),
          true
        )

        await page.getByRole('button', { name: '隐藏浏览器区域', exact: true }).click()
        await page.getByRole('region', { name: '完整对话', exact: true }).waitFor()
        assert.equal(await webpage.count(), 0)
        assert.equal(await linkedChat.count(), 0)
        await page.getByRole('button', { name: '显示浏览器区域', exact: true }).click()
        await webpage.waitFor()
        await linkedChat.waitFor()

        await page.getByRole('button', { name: '隐藏联动对话', exact: true }).click()
        assert.equal(await linkedChat.count(), 0)
        assert.equal(await webpage.isVisible(), true)
        await page.getByRole('button', { name: '显示联动对话', exact: true }).click()
        await linkedChat.waitFor()

        const before = await linkedChat.boundingBox()
        const separator = page.getByRole('separator', {
          name: '调整浏览器联动对话宽度',
          exact: true,
        })
        const handle = await separator.boundingBox()
        assert(before && handle)
        const x = handle.x + handle.width / 2
        const y = handle.y + handle.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x - 90, y, { steps: 4 })
        await page.mouse.up()
        const after = await linkedChat.boundingBox()
        assert(after && after.width > before.width + 50)

        const screenshotDirectory = process.env.VELAROS_TEST_SCREENSHOT_DIR
        if (screenshotDirectory) {
          await mkdir(screenshotDirectory, { recursive: true })
          await page.screenshot({ path: resolve(screenshotDirectory, '浏览器工作台.png') })
        }

        const popupReady = page.waitForEvent('popup')
        await page.getByRole('button', { name: '弹出聊天窗口', exact: true }).click()
        const popup = await popupReady
        await popup.getByRole('dialog', { name: '当前会话聊天', exact: true }).waitFor()
        await popup
          .getByRole('textbox', { name: '输入消息', exact: true })
          .fill('在独立窗口继续讨论')
        assert.equal(await linkedChat.count(), 0)
        assert.equal(await webpage.isVisible(), true)
        // 模拟用户关闭窗口，让真实 beforeunload 回调将聊天交还主窗口。
        await popup.close({ runBeforeUnload: true })
        await linkedChat.waitFor()

        assert.deepEqual(await page.evaluate(() => window.browserLayoutProof.unhandled), [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
