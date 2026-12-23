// 用途：验证归档行操作、右下角批量操作及部分失败重试。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

test('archive row actions, selection, confirmation and partial retry', {
  timeout: 30_000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/pages/archive-browser/index.html',
      plugins: [tailwindcss()],
      boundaryModules: {
        '@/hooks/chat/runtime/hooks/useChat':
          'export const useChatSessionList=()=>window.archiveProof.list',
        '@/contexts/GlobalMessageContext':
          'export const useGlobalMessage=()=>({error:notice=>window.archiveProof.errors.push(notice)})',
      },
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 1040, height: 400 })
      await page.goto(url)
      const box = (title) => page.getByRole('checkbox', { name: `选择“${title}”`, exact: true })
      const toolbar = page.getByRole('group', { name: /^已选 \d+ 项$/ })
      const toolbarButton = (name) => toolbar.getByRole('button', { name, exact: true })
      const button = (name) => page.getByRole('button', { name, exact: true })
      const all = page.getByRole('checkbox', { name: '全选已归档的会话' })
      const title = page.getByText('工具安装记录', { exact: true })
      const rowActions = title
        .locator('../..')
        .getByRole('button', { name: '取消归档' })
        .locator('..')
      const opacity = () => rowActions.evaluate((el) => getComputedStyle(el).opacity)
      await title.waitFor()
      const main = page.getByRole('main')
      const scrollHeight = () => main.evaluate((el) => el.scrollHeight)
      const originalScrollHeight = await scrollHeight()
      const originalTop = (await title.boundingBox()).y
      assert.equal(await toolbar.count(), 0)
      assert.equal(await opacity(), '0')
      await box('工具安装记录').focus()
      assert.equal(await opacity(), '1')
      await box('桌面端导航与页面布局').check()
      await box('消息列表滚动测试').check()
      assert.equal(await all.evaluate((el) => el.indeterminate), true)
      await title.hover()
      assert.equal(await opacity(), '1')
      const restore = rowActions.getByRole('button', { name: '取消归档' })
      assert.equal(await restore.innerText(), '')
      assert.equal(await restore.getAttribute('title'), '取消归档')
      await toolbar.waitFor()
      assert.equal(await toolbar.getAttribute('aria-label'), '已选 2 项')
      assert.equal((await title.boundingBox()).y, originalTop)
      assert.equal(await scrollHeight(), originalScrollHeight)
      assert.deepEqual(await toolbar.getByRole('button').allTextContents(), ['', '', ''])
      const position = await toolbar.boundingBox()
      assert.equal(position.x + position.width, 1040 - 24)
      assert.equal(position.y + position.height, 400 - 24)
      assert.ok(
        await main.evaluate((el) => {
          el.scrollTop = el.scrollHeight
          return el.scrollTop
        })
      )
      assert.deepEqual(await toolbar.boundingBox(), position)
      await main.evaluate((el) => {
        el.scrollTop = 0
      })
      await page.setViewportSize({ width: 1040, height: 650 })
      await toolbarButton('取消').click()
      await toolbar.waitFor({ state: 'detached' })
      assert.equal(await box('桌面端导航与页面布局').isChecked(), false)
      assert.equal(await box('消息列表滚动测试').isChecked(), false)
      await box('桌面端导航与页面布局').check()
      await box('消息列表滚动测试').check()
      if (process.env.VELAROS_ARCHIVE_SCREENSHOT) {
        await page.evaluate(() => document.activeElement?.blur())
        await page.screenshot({
          path: process.env.VELAROS_ARCHIVE_SCREENSHOT,
          animations: 'disabled',
        })
      }
      await toolbarButton('永久删除').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('永久删除选中的 2 项吗？').waitFor()
      await dialog.getByRole('button', { name: '取消' }).click()
      assert.deepEqual(await page.evaluate(() => window.archiveProof.calls), [])
      await page.evaluate(() => {
        window.archiveProof.failOnce = 's1'
      })
      await toolbarButton('永久删除').click()
      await dialog.getByRole('button', { name: '永久删除' }).click()
      await dialog.getByText('永久删除“消息列表滚动测试”吗？').waitFor()
      await dialog.getByRole('button', { name: '永久删除' }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await box('消息列表滚动测试').count(), 0)
      const search = page.getByRole('searchbox')
      await search.fill('任务执行日志')
      await all.check()
      await toolbarButton('取消归档').click()
      await page.getByText('没有匹配的归档').waitFor()
      await search.fill('')
      await button('设计讨论').click()
      await box('布局草稿').check()
      await box('设计讨论').check()
      assert.equal(await box('布局草稿').isEnabled(), false)
      await box('设计讨论').uncheck()
      await box('布局草稿').check()
      await toolbarButton('取消归档').click()
      await box('布局草稿').waitFor({ state: 'detached' })
      await box('设计讨论').check()
      await box('版本发布检查清单').check()
      await toolbarButton('取消归档').click()
      await box('版本发布检查清单').waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.archiveProof.calls), [
        ['deleteSession', 's0'],
        ['deleteSession', 's1'],
        ['deleteSession', 's1'],
        ['restoreSession', 's3'],
        ['restoreMember', 'member'],
        ['restoreFolder', 'folder'],
        ['restoreSession', 's4'],
      ])
      assert.deepEqual(errors, [])
    }
  )
})
