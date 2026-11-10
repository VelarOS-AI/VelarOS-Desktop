// 用途：真实三类入口、人员共存及过期创建保护；不替换会话或持久化实现。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/workspace/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = {
    system: { pickDirectory: () => window.workspaceProof.invoke('directory') },
    project: { addProjectRoot: (...args) => window.workspaceProof.invoke('project', ...args) },
    browser: { enterBrowserSite: (...args) => window.workspaceProof.invoke('browser', ...args) },
    chat: { saveSessionStateSync: (...args) => window.workspaceProof.invoke('session', ...args), saveFolderRegistrySync: (...args) => window.workspaceProof.invoke('registry', ...args) },
    app: { account: { onCloudAccountSnapshotChanged: callback => window.workspaceProof.subscribe('account', callback), onCloudAccountSessionInvalidated: callback => window.workspaceProof.subscribe('invalidated', callback) } },
  };`,
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
  '@/i18n/core/errorMessage':
    'export function translateAppErrorMessage(_locale, error) { return error.message }',
  '@/i18n/core/i18n.shared': 'export function translateMessage(_locale, key) { return key }',
}

test(
  'three ordinary workspace choices coexist with People and discard creation after account or group changes',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.goto(url)
        await page.getByRole('button', { name: /workspace.systemRoot/ }).click()
        await page.waitForFunction(() => window.workspaceProof.snapshot().sessions.length === 1)
        await page.getByRole('button', { name: /workspace.projectRoot/ }).click()
        await page.waitForFunction(() => window.workspaceProof.snapshot().sessions.length === 2)
        await page.getByRole('button', { name: /workspace.browserSite/ }).click()
        await page
          .getByRole('textbox', { name: 'browser.addressInput' })
          .fill('https://example.com/')
        await page.getByRole('button', { name: 'workspace.createAction', exact: true }).click()
        await page.waitForFunction(() => window.workspaceProof.snapshot().sessions.length === 3)
        await page.evaluate(() => window.workspaceProof.addPerson())
        const state = await page.evaluate(() => window.workspaceProof.snapshot())
        assert.equal(state.groups.length, 1)
        assert.equal(state.groups[0].memberSessionIds.length, 4)
        assert.equal(state.sessions.filter((session) => session.personId === null).length, 3)
        assert.equal(
          state.sessions.find((session) => session.space === 'project').rootPath,
          '/work/project'
        )
        assert.equal(
          state.sessions.find((session) => session.space === 'browser').browserSiteUrl,
          'https://example.com/'
        )
        assert.equal(
          state.sessions.filter((session) => typeof session.personId === 'string').length,
          1
        )
        assert.deepEqual(
          state.writes.map((write) => write.kind),
          [
            'session',
            'registry',
            'session',
            'registry',
            'session',
            'registry',
            'session',
            'registry',
          ]
        )

        for (const change of ['invalidateAccount', 'switchGroup']) {
          await page.evaluate(() => window.workspaceProof.holdDirectory())
          await page.getByRole('button', { name: /workspace.projectRoot/ }).click()
          await page.waitForFunction(() => window.workspaceProof.snapshot().pending === 1)
          await page.evaluate((method) => window.workspaceProof[method](), change)
          await page.evaluate(() => window.workspaceProof.releaseDirectory())
          await page.waitForFunction(() => !document.querySelector('button:disabled'))
          assert.equal(
            (await page.evaluate(() => window.workspaceProof.snapshot())).sessions.length,
            4
          )
        }
        await page.getByRole('button', { name: 'workspace.peopleAlternative' }).click()
        await page.waitForFunction(
          () => document.querySelector('[data-route]').textContent === '/people'
        )
        assert.deepEqual(
          (await page.evaluate(() => window.workspaceProof.snapshot())).unhandled,
          []
        )
        assert.deepEqual(errors, [])
      }
    )
  }
)
