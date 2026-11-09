// 用途：在真实 React 与 CodeMirror 中核对外部换行更新、选区和编辑历史。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/project/browser/index.html'
const boundaryModules = {
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
}

test(
  'external line endings update the same editor and preserve selection and undo',
  { timeout: 90000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.projectEditing?.openEditor)
      await page.evaluate(() => window.projectEditing.openEditor('alpha\r\nbeta'))
      await page.waitForSelector('.cm-content')
      await page.evaluate(() => {
        const fixture = window.projectEditing
        fixture.originalView = fixture.view()
        fixture.originalView.dispatch({
          selection: { anchor: fixture.originalView.state.doc.length },
        })
        fixture.originalView.focus()
      })
      await page.keyboard.type('X')
      await page.waitForFunction(() => window.projectEditing.current.content === 'alpha\r\nbetaX')
      const selection = await page.evaluate(
        () => window.projectEditing.view().state.selection.main.head
      )
      await page.evaluate(() => window.projectEditing.current.replace('alpha\nbetaX'))
      await page.waitForFunction(() => window.projectEditing.view().state.lineBreak === '\n')
      assert.equal(
        await page.evaluate(
          () => window.projectEditing.view() === window.projectEditing.originalView
        ),
        true
      )
      assert.equal(
        await page.evaluate(() => window.projectEditing.view().state.selection.main.head),
        selection
      )
      await page.keyboard.press('ControlOrMeta+z')
      await page.waitForFunction(() => window.projectEditing.current.content === 'alpha\nbeta')
      await page.keyboard.type('Y')
      await page.waitForFunction(() => window.projectEditing.current.content === 'alpha\nbetaY')
      await page.keyboard.press('ControlOrMeta+s')
      await page.waitForFunction(() => window.projectEditing.saved.length === 1)
      assert.deepEqual(await page.evaluate(() => window.projectEditing.saved), ['alpha\nbetaY'])

      await page.evaluate(() => window.projectEditing.current.replace('fresh\r\nnext\r\nbody'))
      await page.waitForFunction(
        () => window.projectEditing.view().state.sliceDoc() === 'fresh\r\nnext\r\nbody'
      )
      await page.evaluate(() => {
        const view = window.projectEditing.view()
        view.dispatch({ selection: { anchor: view.state.doc.length } })
        view.focus()
      })
      await page.keyboard.type('Z')
      await page.waitForFunction(
        () => window.projectEditing.current.content === 'fresh\r\nnext\r\nbodyZ'
      )
      await page.keyboard.press('ControlOrMeta+s')
      await page.waitForFunction(() => window.projectEditing.saved.length === 2)
      assert.deepEqual(await page.evaluate(() => window.projectEditing.saved), [
        'alpha\nbetaY',
        'fresh\r\nnext\r\nbodyZ',
      ])
      assert.equal(
        await page.evaluate(
          () => window.projectEditing.view() === window.projectEditing.originalView
        ),
        true
      )
      assert.deepEqual(errors, [])
    })
  }
)
