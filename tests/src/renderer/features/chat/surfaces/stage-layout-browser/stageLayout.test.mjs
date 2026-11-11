// 用途：验证统一工作台按需文件面板保留草稿、恢复分栏与指针尺寸。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/chat/surfaces/stage-layout-browser/index.html'
const boundaryModules = {
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
  '@/features/workbench/LocalFileStage': `
    import { createElement, useEffect } from 'react'
    export function LocalFileStage() {
      useEffect(() => { window.stageLayoutFixture.mounts++; return () => window.stageLayoutFixture.unmounts++ }, [])
      return createElement('section', { 'data-editor-content': '', style: { display: 'flex', flex: 1, minHeight: 0, padding: 16 } }, createElement('input', { 'aria-label': 'Editor draft', defaultValue: 'Editor text' }))
    }
  `,
}

const closeTo = (left, right) => assert.ok(Math.abs(left - right) <= 2, `${left} versus ${right}`)
test(
  'file panel preserves drafts through close, expand and resize',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1200, height: 900 })
        await page.goto(url)
        const chatDraft = page.getByRole('textbox', { name: 'Chat draft', exact: true })
        await chatDraft.fill('Unsaved chat draft')
        await page.getByRole('button', { name: 'Show files', exact: true }).click()
        const editor = page.getByRole('textbox', { name: 'Editor draft', exact: true })
        await editor.fill('Unsaved editor draft')
        await page.getByRole('button', { name: 'workbench.hideFiles', exact: true }).click()
        assert.equal(await editor.isVisible(), false)
        assert.equal(await page.evaluate(() => window.stageLayoutFixture.unmounts), 0)
        await page.getByRole('button', { name: 'Show files', exact: true }).click()
        assert.equal(await editor.inputValue(), 'Unsaved editor draft')
        assert.equal(await chatDraft.inputValue(), 'Unsaved chat draft')
        const readLayout = async () =>
          page.evaluate(() => {
            const content = document.querySelector('[data-has-stage]')
            const rail = document.querySelector('[data-chat-content]').parentElement
            const stage = document.querySelector('[data-editor-content]').parentElement
            const rect = (element) => ({
              width: element.getBoundingClientRect().width,
              height: element.getBoundingClientRect().height,
            })
            return {
              expanded: content.dataset.workspaceStageExpanded,
              content: rect(content),
              stage: rect(stage),
              rail: rect(rail),
              railVisible: getComputedStyle(rail).display !== 'none',
            }
          })
        const before = await readLayout()
        const splitter = await page
          .getByRole('separator', { name: 'codeViewer.resizeWorkspaceStagePanes', exact: true })
          .boundingBox()
        assert.ok(splitter)
        await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + 40)
        await page.mouse.down()
        await page.mouse.move(splitter.x + 60, splitter.y + 40, { steps: 4 })
        await page.mouse.up()
        const resized = await readLayout()
        assert.ok(resized.rail.width > before.rail.width + 20)
        const expand = page.getByRole('button', { name: 'workbench.expandFiles', exact: true })
        await expand.click()
        const expanded = await readLayout()
        assert.equal(expanded.railVisible, false)
        closeTo(expanded.stage.width, expanded.content.width)
        await expand.click()
        closeTo((await readLayout()).rail.width, resized.rail.width)
        await page.setViewportSize({ width: 900, height: 900 })
        const narrow = await readLayout()
        closeTo(narrow.rail.width, narrow.content.width)
        closeTo(narrow.stage.width, narrow.content.width)
        assert.equal(await editor.inputValue(), 'Unsaved editor draft')
        assert.equal(await chatDraft.inputValue(), 'Unsaved chat draft')
        assert.equal(await page.evaluate(() => window.stageLayoutFixture.mounts), 1)
        assert.deepEqual(errors, [])
        await page.evaluate(() => window.stageLayoutFixture.unmount())
      }
    )
  }
)
