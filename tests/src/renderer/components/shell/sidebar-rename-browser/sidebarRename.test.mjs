// 用途：非当前可见成员沿真实权限重命名，输入法确认不能冒充提交。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/components/shell/sidebar-rename-browser/index.html'
const boundaryModules = {
  '@/hooks/chat/runtime/hooks/useChat': `
    export function useChatSessionList() { return window.sidebarRenameProof.useSessionList() }
  `,
  './sidebar/SidebarHeader': 'export function SidebarHeader() { return null }',
  './sidebar/SidebarNavigation': 'export function SidebarNavigation() { return null }',
  './sidebar/SidebarAccountMenu': 'export function SidebarAccountMenu() { return null }',
  '@/contexts/GlobalMessageContext': `
    export function useGlobalMessage() { return window.sidebarRenameProof.message }
  `,
  '@/i18n/core/I18nContext': `
    export function useI18n() { return { locale: 'en-US', t: key => key } }
  `,
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { chat: {
      listBackgroundTasks: (ids, options) => window.sidebarRenameProof.listBackgroundTasks(ids, options),
      onBackgroundTasksChanged: listener => window.sidebarRenameProof.subscribeBackgroundTasks(listener),
    } };
  `,
}

test(
  'sidebar renames visible non-current members without treating IME confirmation as commit',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sidebarRenameProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.sidebarRenameProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const row = (id) =>
        page
          .locator(`[data-sidebar-session-keyboard-item="session:folder:member:${id}"]`)
          .locator('..')
      const rename = () => row('B').getByRole('button', { name: 'sidebar.rename', exact: true })
      const editor = () => row('B').getByRole('textbox')
      const beginRename = async () => {
        await row('B').hover()
        await rename().click()
        await editor().waitFor()
      }
      const waitTitle = (title) =>
        page.waitForFunction(
          (title) =>
            window.sidebarRenameProof.snapshot().sessions.find(({ id }) => id === 'B').title ===
            title,
          title
        )

      await proof('mount')
      let state = await snapshot()
      assert.deepEqual(state.aggregateMemberIds, ['A'], 'only current A is in the aggregate list')
      assert.deepEqual(state.visibleMemberIds, ['A', 'B', 'C'])
      assert.equal(state.activeMemberId, 'A')
      assert.equal(
        await row('A').getByRole('button', { name: 'sidebar.rename', exact: true }).count(),
        0
      )
      assert.equal(
        await row('C').getByRole('button', { name: 'sidebar.rename', exact: true }).count(),
        0
      )
      await beginRename()
      assert.equal(await editor().inputValue(), 'System B')
      await editor().fill('  系统新名  ')
      await editor().evaluate((element) => {
        element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        element.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            isComposing: true,
            bubbles: true,
            cancelable: true,
          })
        )
      })
      assert.equal(await editor().count(), 1)
      assert.deepEqual((await snapshot()).renames, [])
      await editor().evaluate((element) => {
        element.dispatchEvent(
          new CompositionEvent('compositionend', { data: '系统新名', bubbles: true })
        )
        element.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            keyCode: 229,
            bubbles: true,
            cancelable: true,
          })
        )
      })
      assert.equal(await editor().count(), 1)
      assert.deepEqual((await snapshot()).renames, [])
      await editor().press('Enter')
      await waitTitle('系统新名')
      state = await snapshot()
      assert.deepEqual(state.renames, [{ id: 'B', title: '  系统新名  ', accepted: true }])
      assert.equal(state.activeMemberId, 'A', 'renaming B must not select it or mutate A')
      assert.deepEqual(
        state.sessions.map(({ title }) => title),
        ['Project A', '系统新名', 'Browser C']
      )
      assert.equal(await editor().count(), 0)

      await beginRename()
      assert.equal(await editor().inputValue(), '系统新名')
      await editor().fill('cancelled draft')
      await editor().press('Escape')
      assert.equal(await editor().count(), 0)
      assert.equal((await snapshot()).renames.length, 1)
      await beginRename()
      assert.equal(
        await editor().inputValue(),
        '系统新名',
        'cancel cannot leave an orphan title draft'
      )
      await editor().fill('Blur title')
      await editor().blur()
      await waitTitle('Blur title')
      assert.equal((await snapshot()).renames.length, 2)

      await beginRename()
      await editor().fill('   ')
      await editor().press('Enter')
      assert.equal(await editor().count(), 0)
      state = await snapshot()
      assert.equal(state.sessions.find(({ id }) => id === 'B').title, 'Blur title')
      assert.deepEqual(state.renames[2], { id: 'B', title: '   ', accepted: false })
      for (const id of ['A', 'C']) {
        assert.equal(
          await proof('renameDirect', { id, title: 'forbidden rename' }),
          false,
          'final store permission must still reject bound project/browser members'
        )
      }
      state = await snapshot()
      assert.deepEqual(
        state.sessions.map(({ title }) => title),
        ['Project A', 'Blur title', 'Browser C']
      )
      assert.deepEqual(state.notices, [])
      assert.deepEqual(state.unexpectedCalls, [])
      assert.deepEqual(state.unhandled, [])
      await proof('unmount')
      assert.deepEqual(errors, [])
    })
  }
)
