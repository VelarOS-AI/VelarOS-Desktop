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
  '@/hooks/app/provider/AppConfigProvider': `
    export const useRendererPreferences = () => ({debugFeaturesEnabled:true})
    export const useAppConfig = () => ({modelProvider:{}})
  `,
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

async function verifyScrollableList(page, list) {
  await list.getByRole('button').first().waitFor()
  const { clientHeight, scrollHeight } = await list.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }))
  assert.ok(clientHeight <= 184 && scrollHeight > clientHeight)
  await list.hover()
  await page.mouse.wheel(0, 240)
  await page.waitForFunction((element) => element.scrollTop > 0, await list.elementHandle())
  await list.evaluate((element) => element.scrollTo(0, 0))
}

test('split top-bar bindings and tools preserve browser access and file drafts', {
  timeout: 90_000,
}, async () => {
  const screenshots = resolve('.velaros/workspace/workbench-controls')
  await mkdir(screenshots, { recursive: true })
  await withRendererBrowser(
    {
      fixturePath:
        '/tests/src/renderer/features/chat/surfaces/workbench-controls-browser/index.html',
      boundaryModules,
      plugins: [
        tailwindcss(),
        {
          name: 'workbench-diff-dependencies',
          config: () => ({
            // 展开差异时才加载的 Markdown 依赖提前预构建，避免交互途中重载页面。
            optimizeDeps: {
              include: ['@streamdown/code', '@streamdown/math', '@streamdown/mermaid'],
            },
          }),
        },
      ],
    },
    async ({ page, url, errors }) => {
      page.setDefaultTimeout(6_000)
      await page.setViewportSize({ width: 1280, height: 800 })
      const pickerChunks = new Set()
      page.on('request', (request) => {
        const match = /\/(ChatPersonPicker|ChatProjectPicker)\.tsx(?:\?|$)/u.exec(request.url())
        if (match) pickerChunks.add(match[1])
      })
      await page.goto(url)
      const toolbar = page.locator('.controls-toolbar')
      const bindings = toolbar.locator('[data-tour-id="workbench-tools"]')
      const tools = toolbar.locator('[data-tour-id="workbench-actions"]')
      const bindPerson = bindings.getByRole('button', { name: '绑定人员', exact: true })
      const bindProject = bindings.getByRole('button', { name: '绑定项目', exact: true })
      const browserButton = tools.getByRole('button', { name: '浏览器', exact: true })
      await bindPerson.waitFor()
      assert.equal(await bindings.getByRole('button').count(), 2)
      assert.equal(await browserButton.count(), 0)
      const setFeature = (id, enabled) =>
        page.evaluate(
          ([id, enabled]) => {
            window.controlsProof.catalog.publish(
              ['people', '@velaros-ai/skill-project', '@velaros-ai/skill-browser', 'ui-review'].map(
                (key) => ({
                  id: key,
                  installed: true,
                  enabled: key !== id || enabled,
                })
              ),
              { kind: 'activation', id, enabled }
            )
          },
          [id, enabled]
        )
      const setBrowserFeature = (enabled) => setFeature('@velaros-ai/skill-browser', enabled)
      await setBrowserFeature(true)
      await browserButton.waitFor()
      assert.equal(await tools.getByRole('button').count(), 4)
      const openWorkers = tools.getByRole('button', { name: '打开子任务面板', exact: true })
      assert.equal(await openWorkers.count(), 0)
      assert.equal(
        await tools.getByRole('button').last().getAttribute('aria-label'),
        '打开文件面板'
      )
      const bindingsBounds = await bindings.boundingBox()
      const toolsBounds = await tools.boundingBox()
      assert.ok(
        bindingsBounds && toolsBounds && bindingsBounds.x + bindingsBounds.width < toolsBounds.x
      )
      await page.screenshot({ path: resolve(screenshots, '01-empty.png') })
      await browserButton.click()
      await page.waitForFunction(() => window.controlsProof.snapshot().browserVisible)
      await browserButton.click()
      await page.waitForFunction(() => !window.controlsProof.snapshot().browserVisible)
      await setBrowserFeature(false)
      await browserButton.waitFor({ state: 'detached' })
      await setBrowserFeature(true)
      const debug = tools.getByRole('button', { name: '调试面板', exact: true })
      await debug.click()
      assert.equal(await debug.getAttribute('aria-pressed'), 'true')
      await debug.click()
      assert.equal(await debug.getAttribute('aria-pressed'), 'false')
      const consoleButton = tools.getByRole('button', { name: '控制台', exact: true })
      const openingConsole = page.waitForEvent('popup')
      await consoleButton.click()
      const consoleWindow = await openingConsole
      await consoleWindow.getByText('控制台内容').waitFor()
      assert.equal(await consoleButton.getAttribute('data-active'), 'true')
      const closingConsole = consoleWindow.waitForEvent('close')
      await consoleButton.click()
      await closingConsole
      assert.equal(await consoleButton.getAttribute('aria-pressed'), 'false')
      assert.deepEqual([...pickerChunks], [])
      await bindPerson.click()
      await verifyScrollableList(page, page.getByRole('group', { name: '我的成员' }))
      assert.deepEqual([...pickerChunks], ['ChatPersonPicker'])
      await page.getByRole('textbox', { name: '搜索已创建的人员' }).fill('ui-review')
      assert.equal(await page.getByRole('button', { name: /程墨 项目统筹/ }).count(), 0)
      const matchingPerson = page.getByRole('button', { name: /林乔 前端开发/ })
      await matchingPerson.waitFor()
      await setFeature('ui-review', false)
      await matchingPerson.waitFor({ state: 'detached' })
      await setFeature('ui-review', true)
      await matchingPerson.click()
      const boundPerson = bindings.getByRole('button', { name: '选择人员 · 林乔' })
      await boundPerson.locator('img').waitFor()
      assert.match(await boundPerson.locator('img').getAttribute('src'), /^data:image[/]png/)
      assert.equal(
        (await page.evaluate(() => window.controlsProof.snapshot())).personId,
        '4fc74129-7db7-4b1b-944a-b27af0255748'
      )
      await boundPerson.click()
      const members = page.getByRole('group', { name: '我的成员' })
      await members.waitFor()
      await setFeature('people', false)
      await members.waitFor({ state: 'detached' })
      await boundPerson.waitFor({ state: 'detached' })
      assert.equal(await bindPerson.count(), 0)
      assert.equal(await bindProject.count(), 1)
      assert.equal(await browserButton.count(), 1)
      assert.equal(
        await page.evaluate(() => window.controlsProof.snapshot().personId),
        '4fc74129-7db7-4b1b-944a-b27af0255748'
      )
      await setFeature('people', true)
      await boundPerson.waitFor()
      await page.evaluate(() => window.controlsProof.addWorkers())
      const titleButton = toolbar.getByRole('button', { name: '工作台调研', exact: true })
      await titleButton.waitFor()
      const gapRegion = await titleButton.evaluate((button) => {
        const left = document
          .querySelector('[data-tour-id="workbench-tools"]')
          .getBoundingClientRect()
        const center = button.getBoundingClientRect()
        if (left.right >= center.left) throw new Error('Expected a gap before the title')
        const x = (left.right + center.left) / 2
        const y = center.top + center.height / 2
        for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
          const region = getComputedStyle(el).getPropertyValue('app-region')
          if (region === 'drag' || region === 'no-drag') return region
        }
        return 'none'
      })
      assert.equal(gapRegion, 'drag')
      assert.ok(
        await toolbar
          .getByRole('button')
          .evaluateAll((buttons) =>
            buttons.every(
              (button) => getComputedStyle(button).getPropertyValue('app-region') === 'no-drag'
            )
          )
      )
      await titleButton.click()
      await page.getByRole('menuitem', { name: '重命名会话', exact: true }).click()
      const titleInput = toolbar.getByRole('textbox', { name: '重命名会话', exact: true })
      assert.equal(
        await titleInput.evaluate((input) =>
          getComputedStyle(input).getPropertyValue('app-region')
        ),
        'no-drag'
      )
      await titleInput.press('Escape')
      const chat = page.locator('.controls-chat')
      await chat.getByText('独立任务', { exact: true }).click()
      const files = page.getByRole('region', { name: '文件', exact: true })
      await files.getByText('独立任务的回答', { exact: true }).waitFor()
      await chat.getByRole('button', { name: '重开同一附件' }).click()
      const attachment = files.getByRole('tab', { name: /fast.txt/, selected: true })
      await attachment.getByRole('button', { name: '关闭选项卡' }).click()
      const onlyTab = files.getByRole('tab', { name: /独立任务/, selected: true })
      await onlyTab.getByRole('button', { name: '关闭选项卡' }).click()
      assert.equal(await files.getByRole('tab').count(), 0)
      await tools.getByRole('button', { name: '收起文件面板', exact: true }).click()
      await bindProject.click()
      const projectDialog = page.getByRole('dialog', { name: '选择项目', exact: true })
      const boundProjects = projectDialog.getByRole('group', { name: '已绑定项目' })
      const recentProjects = projectDialog.getByRole('group', { name: '最近绑定' })
      assert.ok(pickerChunks.has('ChatProjectPicker'))
      const projectSearch = projectDialog.getByRole('textbox', { name: '搜索最近绑定的项目' })
      await verifyScrollableList(page, recentProjects.getByRole('button').first().locator('..'))
      await projectSearch.fill('桌面')
      await recentProjects.getByRole('button', { name: /桌面项目/ }).waitFor()
      assert.equal(await recentProjects.getByRole('button', { name: /历史项目/ }).count(), 0)
      await page.screenshot({ path: resolve(screenshots, '06-recent-projects.png') })
      await boundProjects.getByRole('button', { name: '绑定项目', exact: true }).click()
      const boundProject = bindings.getByRole('button', { name: '选择项目 · 网站项目' })
      await boundProject.locator('svg').waitFor()
      const project = boundProjects.getByRole('button', {
        name: '切换项目 网站项目',
        exact: true,
      })
      const recentWebsite = recentProjects.getByRole('button', { name: /网站项目.*已绑定/ })
      await recentWebsite.waitFor()
      assert.equal(await projectSearch.inputValue(), '')
      assert.equal(
        await tools.getByRole('button', { name: '打开文件面板' }).getAttribute('aria-pressed'),
        'false'
      )
      await page.screenshot({ path: resolve(screenshots, '02-bound.png') })
      await projectDialog.screenshot({ path: resolve(screenshots, '02-bound-panel.png') })
      await project.click()
      await projectDialog.waitFor()
      await projectSearch.press('Escape')
      const stage = page.getByRole('region', { name: '网站项目', exact: true })
      const websiteChanges = chat.getByRole('group', { name: '网站项目', exact: true })
      const desktopChanges = chat.getByRole('group', { name: '桌面项目', exact: true })
      const review = websiteChanges.getByRole('button', { name: '审核', exact: true })
      const expandWebsite = websiteChanges.getByRole('button', { name: '展开 网站项目' })
      const collapseWebsite = websiteChanges.getByRole('button', { name: '收起 网站项目' })
      const expandDesktop = desktopChanges.getByRole('button', { name: '展开 桌面项目' })
      const firstChange = websiteChanges.getByRole('button', { name: 'README.md', exact: true })
      const secondChange = websiteChanges.getByRole('button', {
        name: 'docs/guide.md',
        exact: true,
      })
      await desktopChanges.waitFor()
      const headerBounds = await Promise.all([
        websiteChanges.getByText('网站项目', { exact: true }).boundingBox(),
        websiteChanges.getByText(/2 个文件/).boundingBox(),
        review.boundingBox(),
        expandWebsite.boundingBox(),
        desktopChanges.boundingBox(),
      ])
      assert.ok(headerBounds.every(Boolean))
      const [title, count, reviewButton, expandButton, desktopRow] = headerBounds
      const middle = ({ y, height }) => y + height / 2
      assert.ok(Math.abs(middle(title) - middle(count)) < 4)
      assert.ok(Math.abs(middle(title) - middle(reviewButton)) < 4)
      assert.ok(Math.abs(middle(title) - middle(expandButton)) < 4)
      assert.ok(title.x < count.x && reviewButton.x < expandButton.x)
      assert.ok(desktopRow.y >= expandButton.y + expandButton.height)
      assert.equal(await page.getByText(/运行前已有改动/).count(), 0)
      assert.equal(await expandWebsite.getAttribute('aria-expanded'), 'false')
      assert.equal(await firstChange.count(), 0)
      // 点击头部摘要区（非按钮区）也能展开/收起，且悬浮显示手型光标。
      const summaryTrigger = websiteChanges.getByRole('button', { name: /2 个文件/ })
      assert.equal(
        await summaryTrigger.evaluate((element) => getComputedStyle(element).cursor),
        'pointer'
      )
      await summaryTrigger.click()
      assert.equal(await collapseWebsite.getAttribute('aria-expanded'), 'true')
      assert.equal(await firstChange.count(), 1)
      await summaryTrigger.click()
      assert.equal(await expandWebsite.getAttribute('aria-expanded'), 'false')
      await review.click()
      await stage.getByText('README.md', { exact: true }).waitFor()
      assert.equal(await page.getByRole('tab').count(), 0)
      assert.equal(await expandWebsite.getAttribute('aria-expanded'), 'false')
      await expandWebsite.click()
      assert.equal(await expandDesktop.getAttribute('aria-expanded'), 'false')
      assert.equal(await firstChange.getAttribute('aria-expanded'), 'false')
      await firstChange.click()
      await page.getByRole('button', { name: '切换文件树', exact: true }).click()
      await review.click()
      await stage.getByRole('textbox', { name: '搜索文件或内容…', exact: true }).waitFor()
      assert.equal(await firstChange.getAttribute('aria-expanded'), 'true')
      assert.equal(await secondChange.getAttribute('aria-expanded'), 'false')
      assert.equal(await page.getByRole('tab').count(), 0)
      await collapseWebsite.click()
      await expandDesktop.click()
      await desktopChanges.getByRole('button', { name: 'notes.md', exact: true }).waitFor()
      assert.equal(await firstChange.count(), 0)
      await desktopChanges.getByRole('button', { name: '收起 桌面项目' }).click()
      await expandWebsite.click()
      assert.equal(await firstChange.getAttribute('aria-expanded'), 'true')
      await firstChange.click()
      await collapseWebsite.click()
      await stage.getByText('README.md', { exact: true }).click()
      await page.getByRole('textbox', { name: '文件内容' }).fill('未保存的项目草稿')
      const unmountsBeforeSwitch = await page.evaluate(() => window.controlsProof.editorUnmounts)
      await chat.getByText('第一项调研', { exact: true }).click()
      const firstTab = stage.getByRole('tab', { name: /第一项调研/ })
      const resumedTab = stage.getByRole('tab', { name: /续做调研/ })
      const readmeTab = stage.getByRole('tab', { name: /README.md/ })
      await stage.getByText('第一项调研的回答', { exact: true }).waitFor()
      assert.equal(await firstTab.getAttribute('aria-selected'), 'true')
      assert.equal(await stage.getByRole('tab').count(), 2)
      assert.equal(await stage.getByText('续做调研的回答', { exact: true }).count(), 0)
      await chat.getByText('续做调研', { exact: true }).click()
      await stage.getByText('续做调研的回答', { exact: true }).waitFor()
      assert.equal(await resumedTab.getAttribute('aria-selected'), 'true')
      await stage.getByText('请完成续做调研并列出依据。', { exact: true }).waitFor()
      assert.equal(await stage.getByText('第一项调研的回答', { exact: true }).count(), 1)
      assert.equal(await stage.getByRole('textbox', { name: '文件内容' }).count(), 0)
      await page.screenshot({ path: resolve(screenshots, '07-worker-tabs.png') })
      await chat.getByText('第一项调研', { exact: true }).click()
      assert.equal(await firstTab.getAttribute('aria-selected'), 'true')
      assert.equal(await stage.getByRole('tab').count(), 3)
      await readmeTab.click()
      assert.equal(await readmeTab.getAttribute('aria-selected'), 'true')
      await resumedTab.click()
      await resumedTab.getByRole('button', { name: '关闭选项卡' }).click()
      assert.equal(await firstTab.getAttribute('aria-selected'), 'true')
      await firstTab.getByRole('button', { name: '关闭选项卡' }).click()
      assert.equal(await readmeTab.getAttribute('aria-selected'), 'true')
      assert.equal(await stage.getByRole('tab').count(), 1)
      await page.getByRole('button', { name: '切换文件树', exact: true }).click()
      assert.equal(
        await page.getByRole('textbox', { name: '文件内容' }).inputValue(),
        '未保存的项目草稿'
      )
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
      assert.equal(
        await page.evaluate(() => window.controlsProof.editorUnmounts),
        unmountsBeforeSwitch
      )
      await page.setViewportSize({ width: 900, height: 800 })
      const split = await readLayout()
      closeTo(split.rail + split.stage, split.content)
      await page.setViewportSize({ width: 799, height: 800 })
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
        'D:/输出/fast.txt',
        'D:/输出/slow.txt',
        'D:/输出/fast.txt',
        'D:/输出/fast.txt',
      ])
      assert.equal(await browserButton.locator('svg circle').count(), 2)
      await browserButton.click()
      await page.waitForFunction(() => window.controlsProof.snapshot().browserVisible)
      const snapshot = await page.evaluate(() => window.controlsProof.snapshot())
      const browserCalls = snapshot.calls.filter(
        (call) => call.channel === 'browser:toggle-session-window'
      )
      assert.equal(browserCalls.length, 3)
      assert.match(browserCalls[0].args[0].sessionId, /^session-/)
      assert.ok(snapshot.calls.some((call) => call.channel === 'chat:save-folder-registry'))
      assert.deepEqual(snapshot.notices, [])
      await boundPerson.click()
      await page.getByRole('button', { name: '解除人员绑定', exact: true }).click()
      await bindPerson.waitFor()
      await tools.getByRole('button', { name: '收起文件面板', exact: true }).click()
      await boundProject.click()
      await boundProjects.getByRole('button', { name: '解除绑定', exact: true }).click()
      await bindProject.waitFor()
      await projectSearch.fill('网站')
      assert.equal(await recentWebsite.count(), 0)
      await recentProjects.getByRole('button', { name: /网站项目 D:\/项目\/网站项目/ }).click()
      await boundProject.waitFor()
      await recentWebsite.waitFor()
      assert.equal(
        (await page.evaluate(() => window.controlsProof.snapshot())).calls.filter(
          (call) => call.channel === 'system:pick-directory'
        ).length,
        1
      )
      await recentProjects.getByRole('button', { name: /桌面项目 D:\/项目\/桌面项目/ }).click()
      const secondProject = bindings.getByRole('button', { name: '选择项目 · 桌面项目' })
      await secondProject.getByText('+1', { exact: true }).waitFor()
      await recentProjects.getByRole('button', { name: /桌面项目.*已绑定/ }).waitFor()
      await recentProjects
        .getByRole('button')
        .first()
        .getByText('桌面项目', { exact: true })
        .waitFor()
      assert.equal(await boundProjects.getByRole('button', { name: /^切换项目 / }).count(), 2)
      assert.equal(
        await tools.getByRole('button', { name: '打开文件面板' }).getAttribute('aria-pressed'),
        'false'
      )
      await page.setViewportSize({ width: 420, height: 740 })
      const firstProject = projectDialog.getByRole('button', { name: '切换项目 网站项目' })
      await firstProject.click()
      await projectDialog
        .getByRole('button', { name: '切换项目 网站项目', pressed: true })
        .waitFor()
      assert.equal(
        await tools.getByRole('button', { name: '打开文件面板' }).getAttribute('aria-pressed'),
        'false'
      )
      await projectSearch.focus()
      const searchBounds = await projectDialog.getByRole('textbox').boundingBox()
      const projectBounds = await firstProject.boundingBox()
      assert.ok(
        searchBounds && projectBounds && searchBounds.y + searchBounds.height <= projectBounds.y
      )
      const unbind = await firstProject
        .locator('..')
        .getByRole('button', { name: '解除绑定' })
        .elementHandle()
      await projectSearch.hover()
      await page.waitForFunction((button) => getComputedStyle(button).opacity === '0', unbind)
      await firstProject.hover()
      await page.waitForFunction((button) => getComputedStyle(button).opacity === '1', unbind)
      const hoverBackgrounds = await firstProject.evaluate((button) => ({
        action: getComputedStyle(button).backgroundColor,
        row: getComputedStyle(button.parentElement).backgroundColor,
      }))
      assert.equal(hoverBackgrounds.action, 'rgba(0, 0, 0, 0)')
      assert.notEqual(hoverBackgrounds.row, hoverBackgrounds.action)
      await projectDialog.getByRole('textbox').hover()
      await page.waitForFunction((button) => getComputedStyle(button).opacity === '0', unbind)
      await page.screenshot({
        path: resolve(screenshots, '04-narrow.png'),
        animations: 'disabled',
      })
      const bounds = await projectDialog.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 420)

      await projectSearch.press('Escape')
      await page.setViewportSize({ width: 1280, height: 800 })
      await review.click()
      const websiteTreeFile = stage.getByRole('button', { name: 'README.md', exact: true })
      await websiteTreeFile.waitFor()
      await desktopChanges.getByRole('button', { name: '审核', exact: true }).click()
      const desktopStage = page.getByRole('region', { name: '桌面项目', exact: true })
      await desktopStage.getByRole('button', { name: 'notes.md', exact: true }).waitFor()
      assert.equal(await stage.count(), 0)
      await secondProject.waitFor()
      await review.click()
      await websiteTreeFile.waitFor()
      assert.equal(await desktopStage.count(), 0)
      const projectSwitches = (await page.evaluate(() => window.controlsProof.snapshot())).calls
        .filter((call) => call.channel === 'project:set-active-root')
        .map((call) => call.args[0].path)
      assert.deepEqual(projectSwitches.slice(-2), ['D:/项目/桌面项目', 'D:/项目/网站项目'])
      const currentBinding = bindings.getByRole('button', { name: '选择项目 · 网站项目' })
      await currentBinding.click()
      await page.evaluate(() => window.controlsProof.holdDirectory())
      await projectDialog.getByRole('button', { name: '绑定项目', exact: true }).click()
      const countProjectOperations = () =>
        page.evaluate(
          () =>
            window.controlsProof
              .snapshot()
              .calls.filter(
                (call) =>
                  call.channel === 'project:add-root' || call.channel === 'project:list-recent'
              ).length
        )
      const beforeClose = await countProjectOperations()
      await page.evaluate(() => {
        const id = '@velaros-ai/skill-project'
        window.controlsProof.catalog.publish([{ id, installed: true, enabled: false }], {
          kind: 'activation',
          id,
          enabled: false,
        })
      })
      await currentBinding.waitFor({ state: 'detached' })
      await bindings.waitFor({ state: 'detached' })
      await page.evaluate(async () => {
        window.controlsProof.selectDirectory('/late-directory')
        await new Promise(requestAnimationFrame)
      })
      assert.equal(await countProjectOperations(), beforeClose)

      assert.deepEqual((await page.evaluate(() => window.controlsProof.snapshot())).unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})
