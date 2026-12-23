// 用途：管理页切换时，标题、操作区、分隔线和正文在同一容器宽度下保持对齐。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

test('desktop headers align with and without descriptions at desktop and split-pane widths', async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/components/shell/desktop-page-browser/index.html',
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      await page.getByRole('heading', { name: '归档' }).waitFor()
      for (const width of [1100, 390]) {
        await page.locator('#root').evaluate((root, width) => {
          root.style.width = `${width}px`
        }, width)
        const metrics = await page.locator('main').evaluateAll(
          (pages, narrow) =>
            pages.map((page) => {
              const header = page.querySelector('header')
              const rect = header.getBoundingClientRect()
              const title = header.querySelector('h1').getBoundingClientRect()
              const controls = header
                .querySelector('[role="tablist"],button,[data-slot="search-field"]')
                ?.getBoundingClientRect()
              return {
                titleX: title.x - rect.x,
                titleY: title.y - rect.y,
                controlsY: controls && controls.y - rect.y,
                controlsHeight: controls?.height,
                controlsInset:
                  controls && (narrow ? controls.left - rect.left : rect.right - controls.right),
                headerHeight: rect.height,
                bodyY: header.nextElementSibling.getBoundingClientRect().y - rect.y,
                overflow: page.scrollWidth - page.clientWidth,
              }
            }),
          width === 390
        )
        assert.equal(metrics.length, 4)
        for (const common of metrics) {
          assert.equal(common.titleX, metrics[0].titleX)
          assert.equal(common.titleY, metrics[0].titleY)
          assert.equal(common.overflow, 0)
          assert(common.bodyY > common.headerHeight)
          if (common.controlsHeight !== undefined) {
            assert.deepEqual(common, metrics[0])
            assert.equal(common.controlsInset, 0)
            assert.equal(common.controlsHeight, 36)
          } else if (width === 1100) {
            assert.equal(common.headerHeight, metrics[0].headerHeight)
            assert.equal(common.bodyY, metrics[0].bodyY)
          }
        }
      }
      assert.deepEqual(errors, [])
    }
  )
})
