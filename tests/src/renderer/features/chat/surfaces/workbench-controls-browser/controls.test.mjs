// 用途：验证统一工作台入口、人员与项目绑定及右侧文件树的真实界面流程。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const boundaryModules = {
  '@/hooks/chat/runtime/hooks/useChat': `
    import { useSyncExternalStore } from 'react'
    import { chatStore, getDisplayedChatSession } from '@/hooks/chat/runtime/models/chatStore'
    import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
    export function useChatAppShell() {
      const state = useSyncExternalStore(chatStore.subscribe, chatStore.getState)
      const current = getDisplayedChatSession(state)
      const actions = useChatSessionActions({ locale: 'zh-CN', flushSessionCache: () => {}, bumpConversationVersion: () => {} })
      return { actions, session: { currentSessionId: current.id, personId: current.personId,
        hasStartedChatSession: current.messages.length > 0,
        hasConversation: state.chat.sessions.some(entry => entry.id === current.id) } }
    }
  `,
  '@/runtime/account/CloudAccountContext': `export const useCloudAccount = () => ({state:{status:'ready',snapshot:{account:{id:'fixture-account'}}}})`,
  '@/contexts/GlobalMessageContext': `export const useGlobalMessage = () => ({error: value => window.controlsProof.notices.push(value)})`,
  '@/hooks/app/provider/AppConfigProvider': `export const useRendererPreferences = () => ({debugFeaturesEnabled:false})`,
  '@/features/chat/surfaces/WorkspaceNotebook': `export const WorkspaceNotebook = () => null`,
  '@/features/codeViewer/CodeViewerCodePane': `
    import { createElement, useEffect } from 'react'
    export function CodeViewerCodePane({content,onChange,editable}) {
      useEffect(() => { window.controlsProof.editorMounts++; return () => window.controlsProof.editorUnmounts++ }, [])
      return createElement('textarea', {'aria-label':'文件内容', value:content, readOnly:!editable, onChange:event=>onChange?.(event.target.value)})
    }
  `,
  '@/features/codeViewer/CodeViewerPreviewPane': `export const CodeViewerPreviewPane = () => null`,
  '@/features/codeViewer/CodeViewerDiffPane': `export const CodeViewerDiffPane = () => null`,
}

test(
  'top-bar tools and flat bindings keep browser access and file drafts available',
  { timeout: 90_000 },
  async () => {
    const screenshots = resolve('.velaros/workspace/workbench-controls')
    await mkdir(screenshots, { recursive: true })
    await withRendererBrowser(
      {
        fixturePath:
          '/tests/src/renderer/features/chat/surfaces/workbench-controls-browser/index.html',
        boundaryModules,
        plugins: [tailwindcss()],
      },
      async ({ page, url, errors }) => {
        page.setDefaultTimeout(6_000)
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(url)
        const entry = page.getByRole('button', { name: '工作台', exact: true })
        const toolbar = page.locator('.controls-toolbar')
        await entry.waitFor()
        assert.equal(await toolbar.locator('button').count(), 3)
        await entry.click()
        await page.getByText('未绑定人员', { exact: true }).waitFor()
        await page.getByText('未绑定项目', { exact: true }).waitFor()
        await page.screenshot({ path: resolve(screenshots, '01-empty.png') })
        await toolbar.locator('[data-tour-id="chat-topbar-more"]').click()
        await page.getByRole('menuitem', { name: '浏览器', exact: true }).click()
        await entry.click()
        await page.getByRole('button', { name: '绑定人员', exact: true }).click()
        await page.getByRole('textbox', { name: '搜索已创建的人员' }).fill('林乔')
        await page.getByRole('button', { name: /林乔 前端开发/ }).click()
        await page
          .getByRole('region', { name: '当前人员' })
          .locator('strong')
          .filter({ hasText: '林乔' })
          .waitFor()
        assert.equal(
          (await page.evaluate(() => window.controlsProof.snapshot())).personId,
          '4fc74129-7db7-4b1b-944a-b27af0255748'
        )
        await page.getByRole('button', { name: '绑定项目', exact: true }).click()
        const projectSearch = page.getByRole('textbox', { name: '搜索最近的项目' })
        await projectSearch.fill('桌面')
        await page.getByRole('button', { name: /桌面项目/ }).waitFor()
        assert.equal(await page.getByRole('button', { name: /历史项目/ }).count(), 0)
        await page.screenshot({ path: resolve(screenshots, '06-recent-projects.png') })
        await page.getByRole('button', { name: '选择文件夹', exact: true }).click()
        const project = page.getByRole('button', { name: '打开项目 网站项目', exact: true })
        await project.waitFor()
        await page.screenshot({ path: resolve(screenshots, '02-bound.png') })
        await page
          .getByRole('dialog', { name: '工作台', exact: true })
          .screenshot({ path: resolve(screenshots, '02-bound-panel.png') })
        await project.click()
        await page.getByText('README.md', { exact: true }).waitFor()
        await page.getByText('README.md', { exact: true }).click()
        await page.getByRole('textbox', { name: '文件内容' }).fill('未保存的项目草稿')
        const chatDraft = page.getByRole('textbox', { name: '消息草稿', exact: true })
        await chatDraft.fill('继续完善首页')
        const readLayout = () =>
          page.evaluate(() => {
            const content = document.querySelector('[data-has-stage]')
            const rail = content.firstElementChild
            const stage = content.lastElementChild
            return {
              content: content.getBoundingClientRect().width,
              rail: rail.getBoundingClientRect().width,
              stage: stage.getBoundingClientRect().width,
              railVisible: getComputedStyle(rail).display !== 'none',
            }
          })
        const closeTo = (actual, expected) =>
          assert.ok(Math.abs(actual - expected) <= 2, `${actual} versus ${expected}`)
        const before = await readLayout()
        const splitter = await page
          .getByRole('separator', { name: '调整聊天与文件面板宽度', exact: true })
          .boundingBox()
        assert.ok(splitter)
        await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + 40)
        await page.mouse.down()
        await page.mouse.move(splitter.x + 60, splitter.y + 40, { steps: 4 })
        await page.mouse.up()
        const resized = await readLayout()
        assert.ok(resized.rail > before.rail + 20)
        await page.getByRole('button', { name: '展开文件面板', exact: true }).click()
        const expanded = await readLayout()
        assert.equal(expanded.railVisible, false)
        closeTo(expanded.stage, expanded.content)
        await page.getByRole('button', { name: '还原文件面板', exact: true }).click()
        closeTo((await readLayout()).rail, resized.rail)
        await page.getByRole('button', { name: '切换文件树', exact: true }).click()
        assert.equal(
          await page.getByRole('textbox', { name: '搜索文件或内容…', exact: true }).isVisible(),
          false
        )
        await page.getByRole('button', { name: '切换文件树', exact: true }).click()
        await toolbar.getByRole('button', { name: '收起文件面板', exact: true }).click()
        await toolbar.getByRole('button', { name: '打开文件面板', exact: true }).click()
        assert.equal(
          await page.getByRole('textbox', { name: '文件内容' }).inputValue(),
          '未保存的项目草稿'
        )
        assert.equal(await chatDraft.inputValue(), '继续完善首页')
        assert.equal((await page.evaluate(() => window.controlsProof.snapshot())).editorUnmounts, 0)
        await page.setViewportSize({ width: 900, height: 800 })
        const narrow = await readLayout()
        closeTo(narrow.rail, narrow.content)
        closeTo(narrow.stage, narrow.content)
        assert.equal(
          await page.getByRole('textbox', { name: '文件内容' }).inputValue(),
          '未保存的项目草稿'
        )
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.screenshot({ path: resolve(screenshots, '03-files.png') })
        await page.getByRole('button', { name: '打开两个附件' }).click()
        await page.getByRole('tab', { name: /slow.txt/ }).waitFor()
        const fastTab = page.getByRole('tab', { name: /fast.txt/ })
        assert.equal(await fastTab.getAttribute('aria-selected'), 'true')
        assert.equal(await page.getByRole('tab').count(), 3)
        await page.getByRole('tab', { name: /README.md/ }).click()
        assert.equal(
          await page.getByRole('textbox', { name: '文件内容' }).inputValue(),
          '未保存的项目草稿'
        )
        await page.getByRole('button', { name: '重开同一附件' }).click()
        await page.getByRole('tab', { name: /fast.txt/, selected: true }).waitFor()
        assert.equal(await page.getByRole('tab').count(), 3)
        const attachmentReads = (await page.evaluate(() => window.controlsProof.snapshot())).calls
          .filter((call) => call.channel === 'system:read-local-attachment-file')
          .map((call) => call.args[0].path)
        assert.deepEqual(attachmentReads, [
          'D:/输出/slow.txt',
          'D:/输出/fast.txt',
          'D:/输出/fast.txt',
        ])
        await entry.click()
        await toolbar.locator('[data-tour-id="chat-topbar-more"]').click()
        const browserButton = page.getByRole('menuitem', { name: '浏览器', exact: true })
        assert.equal(await browserButton.locator('svg circle').count(), 2)
        await page.screenshot({ path: resolve(screenshots, '05-more.png') })
        await browserButton.click()
        const snapshot = await page.evaluate(() => window.controlsProof.snapshot())
        const browserCalls = snapshot.calls.filter(
          (call) => call.channel === 'browser:show-session-window'
        )
        assert.equal(browserCalls.length, 2)
        assert.match(browserCalls[0].args[0].sessionId, /^session-/)
        assert.ok(snapshot.calls.some((call) => call.channel === 'chat:save-folder-registry'))
        assert.deepEqual(snapshot.notices, [])
        await entry.click()
        await page.getByRole('button', { name: '解除人员绑定', exact: true }).click()
        await page.getByText('未绑定人员', { exact: true }).waitFor()
        await page.getByRole('button', { name: '解除绑定', exact: true }).click()
        await page.getByText('未绑定项目', { exact: true }).waitFor()
        await page.getByRole('button', { name: '绑定项目', exact: true }).click()
        await page.getByRole('textbox', { name: '搜索最近的项目' }).fill('网站')
        await page.getByRole('button', { name: /网站项目 D:\/项目\/网站项目/ }).click()
        await page.getByRole('button', { name: '打开项目 网站项目', exact: true }).waitFor()
        assert.equal(
          (await page.evaluate(() => window.controlsProof.snapshot())).calls.filter(
            (call) => call.channel === 'system:pick-directory'
          ).length,
          1
        )
        await page.getByRole('button', { name: '解除绑定', exact: true }).click()
        await page.getByText('未绑定项目', { exact: true }).waitFor()
        await page.setViewportSize({ width: 420, height: 740 })
        await page.screenshot({ path: resolve(screenshots, '04-narrow.png') })
        const bounds = await page.getByRole('dialog', { name: '工作台', exact: true }).boundingBox()
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 420)
        assert.deepEqual((await page.evaluate(() => window.controlsProof.snapshot())).unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
