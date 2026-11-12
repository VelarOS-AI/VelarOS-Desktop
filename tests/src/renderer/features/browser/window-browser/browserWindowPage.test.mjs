import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const boundaryModules = {
  '@/hooks/app/provider/AppConfigProvider': `export function useAppConfig() { return { browser: { config: { searchEngine: 'google' } } } }`,
  '@/ipc': `const call = (method,input) => Promise.resolve(window.browserWindowProof.invoke(method,input));
    export const rendererIpc = { browser: {
      getSessionState: sessionId => call('getSessionState',{sessionId}),
      showBrowserPanelWindow: (sessionId,panel) => call('showBrowserPanelWindow',{sessionId,panel}),
      enterBrowserSite: (sessionId,url) => call('enterBrowserSite',{sessionId,url}),
      openBrowserHome: sessionId => call('openBrowserHome',{sessionId}),
      navigateBrowserPage: (sessionId,options) => call('navigateBrowserPage',{sessionId,options}),
      setBrowserViewport: (sessionId,options) => call('setBrowserViewport',{sessionId,options}),
      setBrowserPageZoom: (sessionId,options) => call('setBrowserPageZoom',{sessionId,options}),
      captureBrowserPageScreenshot: (sessionId,options) => call('captureBrowserPageScreenshot',{sessionId,options}),
      manageBrowserUserScripts: (sessionId,request) => call('manageBrowserUserScripts',{sessionId,request}),
      getBrowserWorkspaceArtifacts: (sessionId,options) => call('getBrowserWorkspaceArtifacts',{sessionId,options}),
      readBrowserWorkspaceFile: (sessionId,options) => call('readBrowserWorkspaceFile',{sessionId,options}),
      onBrowserSiteChanged: listener => window.browserWindowProof.subscribe(listener),
      onBrowserPageCaptureFreeze: () => () => {},
    }, chat: {
      readLocalAttachmentFile: request => call('readLocalAttachmentFile',request),
    }, system: {
      openPath: (sessionId,path) => call('openPath',{sessionId,path}),
      revealPath: (sessionId,path) => call('revealPath',{sessionId,path}),
    } };`,
}
const screenshots = fileURLToPath(
  new URL('../../../../../../.velaros/workspace/browser-ui-restoration/', import.meta.url)
)

test(
  '原浏览器控件在独立窗口使用同一页面，菜单与面板可操作且视口缩放独立',
  { timeout: 60000 },
  async () => {
    await mkdir(screenshots, { recursive: true })
    await withRendererBrowser(
      {
        fixturePath: '/tests/src/renderer/features/browser/window-browser/index.html',
        boundaryModules,
        plugins: [
          tailwindcss(),
          {
            name: 'browser-panel-fixture-entries',
            config: () => ({
              optimizeDeps: {
                entries: [
                  'tests/src/renderer/features/browser/window-browser/index.html',
                  'src/renderer/src/features/browser/panels/*.tsx',
                ],
              },
            }),
          },
        ],
      },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto(`${url}#/browser?sessionId=browser-window-test`)
        await page.getByText('VelarOS', { exact: true }).waitFor()
        const guest = page.locator('webview')
        await guest.waitFor()
        const originalGuest = await guest.elementHandle()
        await page.screenshot({ path: join(screenshots, 'start-page.png') })
        const snapshot = () => page.evaluate(() => window.browserWindowProof.snapshot())
        const calls = async (method) =>
          (await snapshot()).calls.filter((entry) => entry.method === method)
        assert.equal((await calls('manageBrowserUserScripts')).length, 0)
        assert.equal((await calls('getBrowserWorkspaceArtifacts')).length, 0)

        const search = page.getByRole('textbox', { name: '搜索或输入网址', exact: true })
        await search.fill('VelarOS skills')
        await search.press('Enter')
        await page.waitForFunction(() => window.browserWindowProof.snapshot().state.site !== null)
        assert.equal(
          new URL((await calls('enterBrowserSite')).at(-1).input.url).searchParams.get('q'),
          'VelarOS skills'
        )
        const address = page.getByRole('textbox', { name: '浏览器地址', exact: true })
        await address.click()
        assert.match(await address.inputValue(), /https:\/\//)
        await address.fill('https://example.com/docs')
        await address.press('Enter')
        await page.waitForFunction(
          () => window.browserWindowProof.snapshot().state.url === 'https://example.com/docs'
        )
        assert.equal(await address.inputValue(), 'example.com')
        await page.getByRole('button', { name: '在外部浏览器打开', exact: true }).click()
        assert.deepEqual((await snapshot()).external, ['https://example.com/docs'])

        await page.getByRole('button', { name: '切换到电脑版网页', exact: true }).click()
        await page.waitForFunction(() => {
          const { state } = window.browserWindowProof.snapshot()
          return (
            state.viewport?.width === 1440 &&
            document.querySelector('webview').getBoundingClientRect().width < 1440
          )
        })
        const desktopBounds = await guest.boundingBox()
        const displayScale = desktopBounds.width / 1440
        assert.equal((await snapshot()).state.viewport.height, 900)
        assert.ok(displayScale > 0 && displayScale < 1)
        assert.ok(Math.abs(desktopBounds.height / displayScale - 900) < 1)
        assert.equal((await snapshot()).state.zoomFactor, 1)

        const more = page.getByRole('button', { name: '更多浏览器操作', exact: true })
        await more.click()
        await page.getByRole('menu', { name: '更多浏览器操作' }).waitFor()
        assert.equal(await guest.isVisible(), true)
        assert.equal(
          await page.evaluate((node) => document.querySelector('webview') === node, originalGuest),
          true
        )
        await page.getByRole('menuitem', { name: '页面分辨率', exact: true }).click()
        await page
          .getByRole('dialog', { name: '页面分辨率', exact: true })
          .getByRole('button', { name: /iPhone 13 \/ 14/ })
          .click()
        await page.waitForFunction(
          () => window.browserWindowProof.snapshot().state.viewport?.mobile === true
        )
        assert.equal((await snapshot()).state.viewport.width, 390)
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await page.getByRole('menu', { name: '更多浏览器操作' }).waitFor({ state: 'hidden' })
        await page.evaluate(() => window.browserWindowProof.changeState({ zoomFactor: 1.25 }))
        const zoom = page.getByRole('toolbar', { name: '页面缩放', exact: true })
        await zoom.getByText('125%', { exact: true }).waitFor()
        await zoom.getByRole('button').last().click()
        await zoom.getByText('150%', { exact: true }).waitFor()
        assert.equal((await snapshot()).state.viewport.width, 390)

        await page.evaluate(() =>
          window.browserWindowProof.changeState({
            viewport: { width: 800, height: 600, mobile: false },
          })
        )
        const resize = page.getByRole('group', { name: '拖动调整页面分辨率', exact: true })
        const handle = resize.locator('[data-direction="e"]')
        await handle.waitFor()
        const handleBounds = await handle.boundingBox()
        const startX = handleBounds.x + handleBounds.width - 1
        const startY = handleBounds.y + handleBounds.height / 2
        await page.mouse.move(startX, startY)
        await page.mouse.down()
        await page.mouse.move(startX + 40, startY)
        await page.mouse.up()
        await page.waitForFunction(
          () => window.browserWindowProof.snapshot().state.viewport.width === 880
        )
        assert.deepEqual((await snapshot()).state.viewport, {
          width: 880,
          height: 600,
          mobile: false,
        })

        await more.click()
        await page.getByRole('menuitem', { name: '网页脚本', exact: true }).click()
        assert.deepEqual((await calls('showBrowserPanelWindow')).at(-1).input, {
          sessionId: 'browser-window-test',
          panel: 'scripts',
        })
        const scriptsPage = await page.context().browser().newPage()
        scriptsPage.on('pageerror', (error) => errors.push(error.message))
        await scriptsPage.goto(`${url}#/browser?sessionId=browser-window-test&panel=scripts`)
        await scriptsPage.getByText('页面助手', { exact: true }).click()
        await scriptsPage.locator('#browser-user-script-name').fill('页面助手更新')
        await scriptsPage.getByRole('button', { name: '保存', exact: true }).click()
        await scriptsPage.waitForFunction(() =>
          window.browserWindowProof
            .snapshot()
            .calls.some(
              (entry) =>
                entry.method === 'manageBrowserUserScripts' &&
                entry.input.request.action === 'update'
            )
        )
        const scriptsSnapshot = await scriptsPage.evaluate(() =>
          window.browserWindowProof.snapshot()
        )
        const update = scriptsSnapshot.calls.find(
          (entry) =>
            entry.method === 'manageBrowserUserScripts' && entry.input.request.action === 'update'
        )
        assert.equal(update.input.request.patch.name, '页面助手更新')
        assert.equal(update.input.sessionId, 'browser-window-test')
        assert.equal(await scriptsPage.locator('webview').count(), 0)
        assert.deepEqual(scriptsSnapshot.unhandled, [])
        await scriptsPage.screenshot({ path: join(screenshots, 'scripts-panel.png') })
        await scriptsPage.close()

        await more.click()
        await page.getByRole('menuitem', { name: '已保存内容', exact: true }).click()
        assert.equal((await calls('showBrowserPanelWindow')).at(-1).input.panel, 'artifacts')
        const artifactsPage = await page.context().browser().newPage()
        artifactsPage.on('pageerror', (error) => errors.push(error.message))
        await artifactsPage.goto(`${url}#/browser?sessionId=browser-window-test&panel=artifacts`)
        await artifactsPage.getByRole('button', { name: '文件，1 项', exact: true }).click()
        await artifactsPage.getByRole('button', { name: /notes\.md/ }).click()
        await artifactsPage.getByText('本次浏览器保存的记录', { exact: true }).waitFor()
        const artifactsSnapshot = await artifactsPage.evaluate(() =>
          window.browserWindowProof.snapshot()
        )
        assert.equal(
          artifactsSnapshot.calls.find((entry) => entry.method === 'readBrowserWorkspaceFile').input
            .options.path,
          '/browser-site/notes.md'
        )
        assert.equal(await artifactsPage.locator('webview').count(), 0)
        assert.deepEqual(artifactsSnapshot.unhandled, [])
        await artifactsPage.screenshot({ path: join(screenshots, 'artifacts-panel.png') })
        await artifactsPage.close()
        await more.click()
        await page.getByRole('menuitem', { name: '截屏', exact: true }).click()
        await page.waitForFunction(() =>
          window.browserWindowProof
            .snapshot()
            .calls.some((entry) => entry.method === 'captureBrowserPageScreenshot')
        )
        assert.equal(
          (await calls('captureBrowserPageScreenshot')).at(-1).input.sessionId,
          'browser-window-test'
        )
        await page.getByRole('button', { name: '打开截图', exact: true }).waitFor()
        await page
          .locator('[role="status"][data-visible="true"]')
          .getByText('已保存', { exact: true })
          .waitFor()
        assert.equal(await guest.isVisible(), true)
        assert.equal(
          await page.evaluate((node) => document.querySelector('webview') === node, originalGuest),
          true
        )
        assert.equal(
          (await calls('readLocalAttachmentFile')).at(-1).input.path,
          '/browser-site/artifacts/screenshots/page.png'
        )
        await page.screenshot({ path: join(screenshots, 'screenshot-feedback.png') })
        await page.getByRole('button', { name: '首页', exact: true }).click()
        await page.getByText('VelarOS', { exact: true }).waitFor()
        assert.equal(
          await page.evaluate((node) => document.querySelector('webview') === node, originalGuest),
          true
        )
        assert.deepEqual((await snapshot()).unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
