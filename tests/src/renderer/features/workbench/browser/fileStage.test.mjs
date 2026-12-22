// 用途：验证保存栏布局、图片的真实解码和预览失败后的外部打开动作。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

test('keeps the compact save bar below the editor and previews images in file tabs', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/workbench/browser/index.html',
      boundaryModules: {
        '@/ipc':
          'export const rendererIpc = new Proxy({}, { get: (_, key) => window.fileStageIpc[key] })',
        '@/i18n/core/I18nContext':
          'export const useI18n = () => ({ locale: "en-US", t: key => key })',
        '@/components/shell/RenderErrorBoundary': 'export const renderErrorSelfHealPort = {}',
        '@/features/codeViewer/CodeViewerDiffPane': 'export const CodeViewerDiffPane = () => null',
        '@/features/codeViewer/office/OfficeFileViewer':
          'export default function OfficeFileViewer() { return null }',
      },
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      await page.getByRole('button', { name: 'data.json', exact: true }).click()
      const header = page.locator('header')
      await header.getByRole('tab', { name: /^data\.json\b/ }).waitFor()
      assert.equal(await header.getByText('Files', { exact: true }).isVisible(), false)
      assert.ok((await header.boundingBox()).height <= 40)
      const editor = page.locator('.cm-content')
      const save = page.getByRole('button', { name: 'codeViewer.save', exact: true })
      await save.waitFor()
      assert.equal(await save.isDisabled(), true)
      const status = page.getByRole('status').filter({ hasText: 'codeViewer.saved' })
      const statusBar = status.locator('..')
      const editorBounds = await page.locator('.cm-scroller').boundingBox()
      const bar = await statusBar.boundingBox()
      const stage = await page.locator('#root').boundingBox()
      assert.ok(bar.y >= editorBounds.y + editorBounds.height)
      assert.ok(bar.height <= 22)
      assert.equal(bar.y + bar.height, stage.y + stage.height)

      await editor.fill('{"changed":true}')
      await page.getByRole('status').filter({ hasText: 'codeViewer.unsaved' }).waitFor()
      await editor.press('ControlOrMeta+s')
      await status.waitFor()
      assert.equal(
        await page.evaluate(() => window.fileStageProof.savedContent()),
        '{"changed":true}'
      )

      await page.getByRole('button', { name: 'diagram.SVG', exact: true }).click()
      const image = page.getByRole('img', { name: 'diagram.SVG', exact: true })
      await image.evaluate((element) => element.decode())
      const size = await image.boundingBox()
      assert.ok(size.height < 360 && size.height > 100)
      assert.ok(Math.abs(size.height - 2 * size.width) < 1)
      assert.equal(await save.count(), 0)
      const imageUrl = await image.getAttribute('src')
      await page.getByRole('tab', { name: /^data\.json\b/ }).click()
      await status.waitFor()
      const canReadOldUrl = await page.evaluate(
        async (src) =>
          fetch(src).then(
            () => true,
            () => false
          ),
        imageUrl
      )
      assert.equal(canReadOldUrl, false)
      await page.getByRole('tab', { name: /^diagram\.SVG\b/ }).click()
      await image.evaluate((element) => element.decode())

      await page.getByRole('button', { name: 'image.png', exact: true }).click()
      const png = page.getByRole('img', { name: 'image.png', exact: true })
      await png.evaluate((element) => element.decode())
      assert.equal(await png.evaluate((element) => element.naturalWidth), 1)

      await page.getByRole('button', { name: 'invalid.png', exact: true }).click()
      await page.getByText('codeViewer.previewRenderFailed', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'codeViewer.previewOpenExternally' }).click()
      const opened = await page.evaluate(() => window.fileStageProof.opened)
      assert.equal(opened.length, 1)
      assert.match(opened[0], /[/\\]invalid\.png$/)
      const selected = header.getByRole('tab', { selected: true })
      await selected.press('Home')
      assert.match(await selected.innerText(), /^data\.json/)
      await selected.press('ArrowRight')
      assert.match(await selected.innerText(), /^diagram\.SVG/)
      await selected.press('Delete')
      assert.equal(await header.getByRole('tab').count(), 3)
      assert.equal(await header.getByRole('button', { name: 'Hide files' }).isVisible(), true)
      assert.deepEqual(errors, [])
    }
  )
})

test('preview preserves the draft or reading focus only in the same session', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/workbench/browser/index.html',
      boundaryModules: {
        '@/features/workbench/ProjectFileStage': 'export const ProjectFileStage = () => null',
        '@/features/workbench/WorkbenchStage': 'export const WorkbenchStage = () => null',
      },
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 901, height: 700 })
      await page.goto(url + '?focus')
      const draft = page.getByRole('textbox', { name: 'Draft' })
      const notes = page.getByRole('link', { name: 'Notes' })
      const close = page.getByRole('button', { name: 'Close' })
      const collapsed = () => page.locator('[data-collapsed]').getAttribute('data-collapsed')
      await draft.focus()
      await draft.evaluate((el) => {
        el.setSelectionRange(36, 48, 'backward')
        el.scrollTop = 42
      })
      assert.equal(await collapsed(), 'false')
      await notes.click()
      assert.equal(await collapsed(), 'true')
      await page.setViewportSize({ width: 900, height: 700 })
      assert.equal(await collapsed(), 'true')
      await page.setViewportSize({ width: 901, height: 700 })
      await close.click()
      assert.equal(await collapsed(), 'false')
      assert.deepEqual(
        await draft.evaluate((el) => [
          document.activeElement === el,
          el.selectionStart,
          el.selectionEnd,
          el.selectionDirection,
          el.scrollTop,
        ]),
        [true, 36, 48, 'backward', 42]
      )
      await draft.press('Tab')
      await notes.press('Enter')
      await close.click()
      assert.equal(await notes.evaluate((el) => document.activeElement === el), true)
      await draft.focus()
      await notes.click()
      const next = page.getByRole('button', { name: 'Next' })
      await next.click()
      assert.equal(await next.evaluate((el) => document.activeElement === el), true)
      assert.deepEqual(errors, [])
    }
  )
})
