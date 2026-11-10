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

test(
  'sidebar consumes member self-drops and confines keyboard navigation to its focused non-modal scope',
  { timeout: 60000 },
  async () => {
    const interactionBoundaries = {
      ...boundaryModules,
      '@/hooks/app/useDesktopUpdate': `
        export function useDesktopUpdateState() { return { channel: 'stable' } }
      `,
    }
    delete interactionBoundaries['./sidebar/SidebarHeader']
    await withRendererBrowser(
      { fixturePath, boundaryModules: interactionBoundaries },
      async ({ page, url, errors }) => {
        await page.goto(url)
        await page.waitForFunction(() => !!window.sidebarRenameProof)
        await page.evaluate(() => window.sidebarRenameProof.mount())
        const snapshot = () => page.evaluate(() => window.sidebarRenameProof.snapshot())
        const item = (id) => page.locator(`[data-sidebar-session-keyboard-item="${id}"]`)
        const row = (id) => item(`session:folder:member:${id}`).locator('..')
        const folder = item('folder:folder').locator('..').locator('..')
        const outside = page.getByTestId('outside-sidebar')
        const dragMember = async (id, target) => {
          const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
          try {
            await row(id).dispatchEvent('dragstart', { dataTransfer })
            const rect = await target.boundingBox()
            assert.ok(rect)
            const event = { dataTransfer, clientY: rect.y + rect.height - 1 }
            await target.dispatchEvent('dragover', event)
            await target.dispatchEvent('drop', event)
            await row(id).dispatchEvent('dragend', { dataTransfer })
          } finally {
            await dataTransfer.dispose()
          }
        }
        const waitOrder = (ids) =>
          page.waitForFunction(
            (ids) => window.sidebarRenameProof.snapshot().visibleMemberIds.join() === ids.join(),
            ids
          )
        const waitFocusedItem = (id) =>
          page.waitForFunction(
            (id) =>
              document.activeElement?.getAttribute('data-sidebar-session-keyboard-item') === id,
            id
          )
        const press = async (key) => {
          const before = (await snapshot()).keydowns.length
          await page.keyboard.press(key)
          await page.waitForFunction(
            (before) => window.sidebarRenameProof.snapshot().keydowns.length > before,
            before
          )
          return (await snapshot()).keydowns.at(-1)
        }

        const ignored = await row('A').evaluate((element) => {
          const dataTransfer = new DataTransfer()
          dataTransfer.setData('application/x-external-resource', 'external')
          return ['dragover', 'drop'].map((type) => {
            const event = new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })
            element.dispatchEvent(event)
            return event.defaultPrevented
          })
        })
        assert.deepEqual(ignored, [false, false], 'unknown drag types keep their event ownership')
        await dragMember('A', row('A'))
        assert.deepEqual((await snapshot()).visibleMemberIds, ['A', 'B', 'C'])
        assert.deepEqual(
          (await snapshot()).moves,
          [],
          'self-drop must not bubble into folder append'
        )
        await dragMember('A', row('B'))
        await waitOrder(['B', 'A', 'C'])
        await dragMember('A', folder)
        await waitOrder(['B', 'C', 'A'])
        const moved = await snapshot()
        assert.deepEqual(moved.moves, [
          {
            memberSessionId: 'A',
            targetFolderId: 'folder',
            targetMemberSessionId: 'B',
            placement: 'after',
          },
          {
            memberSessionId: 'A',
            targetFolderId: 'folder',
            targetMemberSessionId: undefined,
            placement: 'inside',
          },
        ])
        assert.equal(moved.versionBumps, 2, 'ordinary drops still use the production move action')

        await outside.click()
        assert.equal(await page.evaluate(() => document.hasFocus()), true)
        const shortcut = await press('Alt')
        assert.equal(shortcut.prevented, true, JSON.stringify(shortcut))
        await waitFocusedItem('session:folder:member:A')
        await press('ArrowUp')
        await waitFocusedItem('session:folder:member:C')
        await press('ArrowDown')
        await waitFocusedItem('session:folder:member:A')
        await outside.focus()
        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
          assert.equal((await press(key)).prevented, false)
          assert.equal(
            await outside.evaluate((element) => element === document.activeElement),
            true
          )
        }
        assert.equal((await snapshot()).sidebarToggles, 0)
        await press('Alt')
        await waitFocusedItem('session:folder:member:A')
        await press('ArrowLeft')
        await waitFocusedItem('header:brand')
        assert.equal((await snapshot()).sidebarToggles, 1)
        await outside.focus()
        assert.equal((await press('ArrowRight')).prevented, false)
        assert.equal((await snapshot()).sidebarToggles, 1)
        await press('Alt')
        await waitFocusedItem('header:brand')
        await press('ArrowRight')
        await waitFocusedItem('session:folder:member:A')
        assert.equal((await snapshot()).sidebarToggles, 2)

        const archive = folder.getByRole('button', { name: 'sidebar.archiveFolder', exact: true })
        await archive.focus()
        await archive.press('Enter')
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        const cancel = dialog.getByRole('button', { name: 'common.cancel', exact: true })
        await cancel.focus()
        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Alt']) {
          assert.equal(
            (await press(key)).prevented,
            false,
            `${key} belongs to the modal interaction`
          )
          assert.equal(await cancel.evaluate((element) => element === document.activeElement), true)
        }
        assert.equal((await snapshot()).sidebarToggles, 2)
        await cancel.click()
        await dialog.waitFor({ state: 'hidden' })
        await outside.focus()
        await press('Alt')
        await waitFocusedItem('session:folder:member:A')
        const final = await snapshot()
        assert.deepEqual(final.visibleMemberIds, ['B', 'C', 'A'])
        assert.deepEqual(final.notices, [])
        assert.deepEqual(final.unexpectedCalls, [])
        assert.deepEqual(final.unhandled, [])
        await page.evaluate(() => window.sidebarRenameProof.unmount())
        assert.deepEqual(errors, [])
      }
    )
  }
)
