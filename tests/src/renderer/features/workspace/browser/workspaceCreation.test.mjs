// 用途：验证三个旧工作台入口、未绑定项目表单与目录创建保留独立会话身份。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/workspace/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = {
    system: { pickDirectory: () => window.workspaceProof.invoke('directory'), setSystemWorkspaceActive: (...args) => window.workspaceProof.invoke('system', ...args) },
    desktop: { getDesktopSpaceOverview: (...args) => window.workspaceProof.invoke('overview', ...args) },
    project: { createProjectDirectory: (...args) => window.workspaceProof.invoke('create', ...args), addProjectRoot: (...args) => window.workspaceProof.invoke('project', ...args), setActiveProjectRoot: (...args) => window.workspaceProof.invoke('project', ...args) },
    browser: { enterBrowserSite: (...args) => window.workspaceProof.invoke('browser', ...args) },
    chat: { saveSessionStateSync: (...args) => window.workspaceProof.invoke('session', ...args), saveFolderRegistrySync: (...args) => window.workspaceProof.invoke('registry', ...args) },
  };`,
  '@/hooks/chat/runtime/hooks/useChat': `export function useChatSessionList() { return { folderGroups: [], archivedFolderGroups: [] } }`,
  '@/runtime/ModelPricingContext': `export function useModelPricing() { return { catalog: null } }`,
  '@/i18n/core/I18nContext':
    "import { translateMessage } from '@/i18n/core/i18n.shared'; export function useI18n() { return { locale: 'zh-CN', t: (key, params) => translateMessage('zh-CN', key, params) } }",
}

test(
  'ordinary launchers restore project setup, opening and creating folders without personnel',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.goto(url)
        const screenshots = process.env.VELAROS_TEST_SCREENSHOT_DIR
        if (screenshots) {
          await mkdir(screenshots, { recursive: true })
          await page.locator('[data-space="system"]').waitFor()
          await page.screenshot({
            path: join(screenshots, '01-工作台创建.png'),
            fullPage: true,
            animations: 'disabled',
          })
        }
        await page.locator('[data-space="system"]').click()
        await page.locator('[data-workspace="system"]').waitFor()
        await page.getByRole('button', { name: 'home', exact: true }).click()
        await page.locator('[data-space="project"]').click()
        if (screenshots)
          await page.screenshot({
            path: join(screenshots, '02-项目创建.png'),
            fullPage: true,
            animations: 'disabled',
          })
        await page.getByRole('button', { name: '打开已有项目', exact: true }).click()
        await page.locator('[data-workspace="project"]').waitFor()
        assert.equal(await page.locator('[data-root]').textContent(), '/work/opened-project')
        await page.getByRole('button', { name: 'add browser', exact: true }).click()
        await page.locator('[data-workspace="browser"]').waitFor()
        await page.getByRole('button', { name: 'home', exact: true }).click()
        await page.locator('[data-space="project"]').click()
        await page.getByRole('button', { name: '新建项目', exact: true }).click()
        await page.getByRole('textbox', { name: '项目名称' }).fill('新的项目')
        await page.getByRole('button', { name: '保存', exact: true }).click()
        await page.locator('[data-workspace="project"]').waitFor()
        const { state, createdName, writes } = await page.evaluate(() =>
          window.workspaceProof.snapshot()
        )
        assert.equal(createdName, '新的项目')
        assert.equal(state.folders.length, 0)
        assert.equal(state.sessions.length, 4)
        assert.ok(state.sessions.every((session) => session.personId === null))
        assert.equal(
          state.sessions.find((session) => session.rootPath === '/work/新的项目').space,
          'project'
        )
        assert.equal(
          state.sessions.filter((session) => session.space === 'project').length,
          2,
          '原地绑定项目成员，没有重复创建'
        )
        assert.ok(writes.some((write) => write.kind === 'session'))
        assert.deepEqual(errors, [])
      }
    )
  }
)
