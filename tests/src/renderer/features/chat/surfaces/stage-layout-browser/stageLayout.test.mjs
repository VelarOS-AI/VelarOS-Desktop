// 用途：真实工作区外壳在窄/宽视口展开铺满、恢复分栏，并保留指针调整与编辑内容。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/chat/surfaces/stage-layout-browser/index.html'
const boundaryModules = {
  '@/hooks/app/provider/AppConfigProvider':
    'export function useRendererPreferences() { return { debugFeaturesEnabled: false } }',
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
  '@/components/shell/RenderErrorBoundary': `
    export const renderErrorSelfHealPort = {
      onCaughtError: error => window.stageLayoutFixture.failures.push(error.message),
      isRecoverableExternally: () => false,
    }
  `,
  '@/features/ChatSystemWorkspaceStage': `
    import { createElement, useEffect } from 'react'
    export function ChatSystemWorkspaceStage({ onStageHasEditorTabsChange }) {
      useEffect(() => {
        onStageHasEditorTabsChange(true)
        return () => onStageHasEditorTabsChange(false)
      }, [onStageHasEditorTabsChange])
      return createElement('section', {
        'data-editor-content': '',
        style: { display: 'flex', flex: 1, minHeight: 0, minWidth: 0, padding: 16 },
      }, createElement('input', { 'aria-label': 'Editor draft', defaultValue: 'Editor text' }))
    }
  `,
}

function closeTo(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= 2, `${label}: ${actual} versus ${expected}`)
}

function assertExpanded(layout) {
  assert.equal(layout.expanded, 'true')
  assert.equal(layout.railVisible, false)
  assert.equal(layout.splitterVisible, false)
  closeTo(layout.stage.width, layout.content.width, 'expanded width')
  closeTo(layout.stage.height, layout.content.height, 'expanded height')
  closeTo(layout.stage.top, layout.content.top, 'expanded top')
  closeTo(layout.stage.bottom, layout.content.bottom, 'expanded bottom')
}

function assertNormal(layout, orientation) {
  assert.equal(layout.expanded, 'false')
  assert.equal(layout.railVisible, true)
  assert.ok(layout.rail.width > 0 && layout.rail.height > 0)
  assert.ok(layout.stage.width > 0 && layout.stage.height > 0)
  if (orientation === 'vertical') {
    assert.equal(layout.splitterVisible, false)
    closeTo(layout.rail.width, layout.content.width, 'stacked rail width')
    closeTo(layout.stage.width, layout.content.width, 'stacked stage width')
    closeTo(layout.stage.top, layout.rail.bottom, 'stacked split')
    closeTo(layout.stage.bottom, layout.content.bottom, 'stacked bottom')
    assert.ok(layout.stage.height < layout.content.height * 0.75)
  } else {
    assert.equal(layout.splitterVisible, true)
    closeTo(layout.rail.height, layout.content.height, 'side rail height')
    closeTo(layout.stage.height, layout.content.height, 'side stage height')
    closeTo(layout.stage.left, layout.rail.right, 'horizontal split')
    closeTo(layout.stage.right, layout.content.right, 'horizontal right')
  }
}

test(
  'workspace stage fills expanded narrow and wide layouts and restores the real split and pointer width',
  { timeout: 90000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 900, height: 900 })
        await page.goto(url)
        const show = page.getByRole('button', {
          name: 'codeViewer.showWorkspaceStage',
          exact: true,
        })
        const expand = page.getByRole('button', {
          name: 'codeViewer.expandWorkspaceStage',
          exact: true,
        })
        const restore = page.getByRole('button', {
          name: 'codeViewer.restoreWorkspaceStage',
          exact: true,
        })
        await show.click()
        await page.getByRole('textbox', { name: 'Editor draft', exact: true }).waitFor()
        await page
          .getByRole('textbox', { name: 'Editor draft', exact: true })
          .fill('Unsaved editor draft')
        await page
          .getByRole('textbox', { name: 'Chat draft', exact: true })
          .fill('Unsaved chat draft')

        await page.getByRole('button', { name: 'Browser module', exact: true }).click()
        const browserDraft = page.getByRole('textbox', { name: 'Browser draft', exact: true })
        await browserDraft.fill('Unsaved browser draft')
        assert.equal(
          await page.getByRole('textbox', { name: 'Editor draft', exact: true }).isVisible(),
          false
        )
        await page
          .getByRole('button', { name: 'codeViewer.hideWorkspaceStage', exact: true })
          .click()
        assert.equal(await browserDraft.isVisible(), false)
        assert.equal(await page.evaluate(() => window.stageLayoutFixture.browserUnmounts), 0)
        await show.click()
        assert.equal(await browserDraft.inputValue(), 'Unsaved browser draft')
        await page.getByRole('button', { name: 'Files module', exact: true }).click()
        assert.equal(
          await page.getByRole('textbox', { name: 'Editor draft', exact: true }).inputValue(),
          'Unsaved editor draft'
        )
        await page.getByRole('button', { name: 'Browser module', exact: true }).click()
        assert.equal(await browserDraft.inputValue(), 'Unsaved browser draft')
        assert.equal(await page.evaluate(() => window.stageLayoutFixture.browserMounts), 1)
        await page.getByRole('button', { name: 'Files module', exact: true }).click()

        const readLayout = async () => {
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          )
          return page.evaluate(() => {
            const content = document.querySelector('[data-has-stage]')
            const rail = document.querySelector('[data-chat-content]').parentElement
            const stage = document.querySelector('[data-editor-content]').parentElement
            const splitter = document.querySelector('[data-chat-workspace-stage-splitter]')
            const rect = (element) => {
              const { top, bottom, left, right, width, height } = element.getBoundingClientRect()
              return { top, bottom, left, right, width, height }
            }
            return {
              expanded: content.dataset.workspaceStageExpanded,
              content: rect(content),
              rail: rect(rail),
              stage: rect(stage),
              railVisible: getComputedStyle(rail).display !== 'none',
              splitterVisible: getComputedStyle(splitter).display !== 'none',
            }
          })
        }

        assertNormal(await readLayout(), 'vertical')
        await expand.click()
        assertExpanded(await readLayout())
        await restore.click()
        assertNormal(await readLayout(), 'vertical')

        await page.setViewportSize({ width: 1200, height: 900 })
        const wideBefore = await readLayout()
        assertNormal(wideBefore, 'horizontal')
        const splitter = page.getByRole('separator', {
          name: 'codeViewer.resizeWorkspaceStagePanes',
          exact: true,
        })
        const handle = await splitter.boundingBox()
        assert.ok(handle)
        const startX = handle.x + handle.width / 2
        const startY = handle.y + handle.height / 2
        await page.mouse.move(startX, startY)
        await page.mouse.down()
        await page.mouse.move(startX + 80, startY, { steps: 4 })
        await page.mouse.up()
        const dragged = await readLayout()
        assertNormal(dragged, 'horizontal')
        assert.ok(dragged.rail.width > wideBefore.rail.width + 20, '真实指针改变聊天列宽')

        await expand.click()
        assertExpanded(await readLayout())
        await restore.click()
        const restored = await readLayout()
        assertNormal(restored, 'horizontal')
        closeTo(restored.rail.width, dragged.rail.width, 'wide restore retains width')

        await expand.click()
        await page.setViewportSize({ width: 900, height: 900 })
        assertExpanded(await readLayout())
        await page.setViewportSize({ width: 1200, height: 900 })
        assertExpanded(await readLayout())
        await restore.click()
        assertNormal(await readLayout(), 'horizontal')
        await page.setViewportSize({ width: 900, height: 900 })
        assertNormal(await readLayout(), 'vertical')

        assert.equal(
          await page.getByRole('textbox', { name: 'Editor draft', exact: true }).inputValue(),
          'Unsaved editor draft'
        )
        assert.equal(
          await page.getByRole('textbox', { name: 'Chat draft', exact: true }).inputValue(),
          'Unsaved chat draft'
        )
        await page.evaluate(() => window.stageLayoutFixture.unmount())
        assert.equal(
          await page.getByRole('button', { name: 'codeViewer.showWorkspaceStage' }).count(),
          0
        )
        assert.deepEqual(await page.evaluate(() => window.stageLayoutFixture.failures), [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
