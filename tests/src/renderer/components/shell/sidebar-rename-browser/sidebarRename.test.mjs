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

test('pins and reorders root sessions and drops them into a collapsed folder', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.sidebarRenameProof)
    await page.evaluate(() => window.sidebarRenameProof.mount(true))
    const item = (kind, id) => page.locator(`[data-sidebar-item="${kind}:${id}"]`)
    const row = (id) => item('session', id).locator('..')
    const folder = item('folder', 'empty')
    const order = () =>
      page
        .locator('[data-tour-id="sidebar-workspace-list"] > li')
        .evaluateAll((rows) =>
          rows.map((entry) =>
            entry.querySelector('[data-sidebar-item]').getAttribute('data-sidebar-item')
          )
        )
    for (const id of ['R2', 'R3']) {
      await row(id).hover()
      await row(id).getByRole('button', { name: 'sidebar.pinWorkspace', exact: true }).click()
    }
    assert.deepEqual((await order()).slice(0, 3), ['session:R2', 'session:R3', 'session:R1'])

    await row('R3').dragTo(row('R2'), {
      sourcePosition: { x: 35, y: 10 },
      targetPosition: { x: 35, y: 3 },
    })
    assert.deepEqual((await order()).slice(0, 3), ['session:R3', 'session:R2', 'session:R1'])

    await folder.locator('..').hover()
    await folder
      .locator('..')
      .getByRole('button', { name: 'sidebar.pinFolder', exact: true })
      .click()
    assert.deepEqual((await order()).slice(0, 4), [
      'session:R3',
      'session:R2',
      'folder:empty',
      'session:R1',
    ])
    await folder.click()
    assert.equal(await folder.getAttribute('aria-expanded'), 'false')
    await row('R3').dragTo(folder, {
      sourcePosition: { x: 35, y: 10 },
      targetPosition: { x: 35, y: 10 },
    })
    const state = await page.evaluate(() => window.sidebarRenameProof.snapshot())
    assert.deepEqual(
      state.sessions.find((session) => session.id === 'R3'),
      {
        id: 'R3',
        title: 'Root three',
        folderId: 'empty',
        isMemberPinned: true,
      }
    )
    assert.equal(await folder.getAttribute('aria-expanded'), 'true')
    assert.equal(await folder.locator('..').locator('..').locator(row('R3')).count(), 1)
    assert.deepEqual(errors, [])
  })
})

test('long titles roll continuously with a small gap and respect reduced motion', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.sidebarRenameProof)
    await page.evaluate(() => window.sidebarRenameProof.mount(true))
    const row = page.locator('[data-sidebar-item="session:R1"]').locator('..')
    const marquee = row.locator('.velar-marquee-text')
    const restingLine = await marquee.evaluate((element) =>
      element.querySelector('.velar-marquee-text-item').getBoundingClientRect().toJSON()
    )
    assert.equal(await marquee.getAttribute('title'), '')
    await marquee.hover()
    await marquee.locator('[aria-hidden="true"]').waitFor({ state: 'visible' })
    const actionTransitions = await row
      .locator('[data-member-pinned]')
      .evaluate((actions) => getComputedStyle(actions).transitionProperty.split(/,\s*/u))
    assert.deepEqual(actionTransitions, ['opacity'])
    const loop = await marquee.evaluate((element) => {
      const track = element.querySelector('.velar-marquee-text-track')
      const staticText = element.querySelector('.velar-marquee-text-item')
      const [first, second] = track.children
      const animation = track.getAnimations()[0]
      animation.pause()
      animation.currentTime = 0
      const width = element.getBoundingClientRect().width
      const line = first.getBoundingClientRect().toJSON()
      const staticAtStart = staticText.getBoundingClientRect().toJSON()
      const firstText = document.createRange()
      firstText.selectNodeContents(first)
      const gap = second.getBoundingClientRect().left - firstText.getBoundingClientRect().right
      animation.currentTime = animation.effect.getTiming().duration - 0.01
      const seam = second.getBoundingClientRect().left - element.getBoundingClientRect().left
      const staticAtSeam = staticText.getBoundingClientRect().toJSON()
      // 位移轨道不能再被浏览器滚动，否则两种位移会叠加。
      element.scrollLeft = 15
      return {
        width,
        line,
        staticAtStart,
        staticAtSeam,
        gap,
        seam,
        scrollLeft: element.scrollLeft,
      }
    })
    assert.equal(loop.line.height, restingLine.height, JSON.stringify(loop))
    assert.ok(Math.abs(loop.line.top - restingLine.top) < 1, JSON.stringify(loop))
    assert.ok(Math.abs(loop.staticAtStart.left - restingLine.left) < 1, JSON.stringify(loop))
    assert.deepEqual(loop.staticAtStart, loop.staticAtSeam)
    assert.equal(loop.scrollLeft, 0)
    assert.ok(loop.gap > 0 && loop.gap < loop.width / 2, JSON.stringify(loop))
    assert.ok(Math.abs(loop.seam) < 1, JSON.stringify(loop))
    const text = '新版聊天页的交互细节与侧栏体验优化，重点检查长标题滚动和窗口缩放验收'
    const preview = text.slice(0, 28) + '…'
    const other = page.locator('[data-sidebar-item="session:R2"] .velar-marquee-text')
    const track = other.locator('.velar-marquee-text-track')
    for (const manual of [false, true]) {
      await page.evaluate((input) => window.sidebarRenameProof.setFirstInput(input), {
        text,
        manual,
      })
      await other.hover()
      await track.waitFor({ state: 'visible' })
      const expected = manual ? preview : text
      assert.deepEqual(await track.locator('span').allTextContents(), [expected, expected])
      assert.equal(
        await track.evaluate((node) => {
          const animation = node.getAnimations()[0]
          animation.pause()
          const width = node.firstElementChild.getBoundingClientRect().width
          animation.currentTime = (animation.effect.getTiming().duration * (width - 32)) / width
          const range = document.createRange()
          range.selectNodeContents(node.firstElementChild)
          const end = range.getBoundingClientRect().right
          const viewport = node.parentElement.getBoundingClientRect()
          return (
            end > viewport.left &&
            end <= viewport.right &&
            getComputedStyle(node.firstElementChild).textOverflow !== 'ellipsis'
          )
        }),
        true
      )
      await marquee.hover()
      await track.waitFor({ state: 'detached' })
      assert.equal(await other.textContent(), preview)
    }
    await marquee.locator('[aria-hidden="true"]').waitFor({ state: 'visible' })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await marquee.locator('[aria-hidden="true"]').waitFor({ state: 'hidden' })
    assert.equal(
      await marquee.evaluate((element) => element.getAnimations({ subtree: true }).length),
      0
    )
    assert.deepEqual(errors, [])
  })
})

test('sidebar renames visible non-current members without treating IME confirmation as commit', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.sidebarRenameProof)
    const proof = (method, value) =>
      page.evaluate(({ method, value }) => window.sidebarRenameProof[method](value), {
        method,
        value,
      })
    const snapshot = () => proof('snapshot')
    const row = (id) => page.locator(`[data-sidebar-item="session:${id}"]`).locator('..')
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
    assert.deepEqual(
      state.aggregateMemberIds,
      ['A', 'B', 'C'],
      'all actual sessions remain independently addressable'
    )
    assert.deepEqual(state.visibleMemberIds, ['A', 'B', 'C'])
    assert.equal(state.activeMemberId, 'A')
    assert.equal(
      await row('A').getByRole('button', { name: 'sidebar.rename', exact: true }).count(),
      1
    )
    assert.equal(
      await row('C').getByRole('button', { name: 'sidebar.rename', exact: true }).count(),
      1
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
        await proof('renameDirect', { id, title: `会话 ${id}` }),
        true,
        'conversation titles remain editable independently of bound resources'
      )
    }
    state = await snapshot()
    assert.deepEqual(
      state.sessions.map(({ title }) => title),
      ['会话 A', 'Blur title', '会话 C']
    )
    assert.deepEqual(state.notices, [])
    assert.deepEqual(state.unexpectedCalls, [])
    assert.deepEqual(state.unhandled, [])
    await proof('unmount')
    assert.deepEqual(errors, [])
  })
})

test('sidebar consumes member self-drops and leaves Alt and arrow keys to the focused controls', {
  timeout: 60000,
}, async () => {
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
      const item = (id) => page.locator(`[data-sidebar-item="${id}"]`)
      const row = (id) => item(`session:${id}`).locator('..')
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
      assert.deepEqual((await snapshot()).moves, [], 'self-drop must not bubble into folder append')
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
      assert.equal(await item('session-action:keyboard').count(), 0)
      for (const target of [outside, item('session:A')]) {
        await target.focus()
        for (const key of ['Alt', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
          assert.equal((await press(key)).prevented, false)
          assert.equal(await target.evaluate((element) => element === document.activeElement), true)
        }
      }
      assert.equal((await snapshot()).sidebarToggles, 0)

      const folderButton = item('folder:folder')
      await folderButton.hover()
      assert.equal(await folder.getByRole('button', { name: 'sidebar.archiveFolder' }).count(), 0)
      const folderMenu = page.getByRole('menu', { name: 'sidebar.folderContextMenu' })
      await folderButton.click({ button: 'right' })
      await folderMenu.waitFor()
      assert.deepEqual(await folderMenu.getByRole('menuitem').allTextContents(), [
        'sidebar.newChat',
        'sidebar.pinFolder',
        'sidebar.archiveFolder',
      ])
      await page.keyboard.press('Escape')
      await folderMenu.waitFor({ state: 'hidden' })
      await folderButton.press('Shift+F10')
      await folderMenu.waitFor()
      await folderMenu.getByRole('menuitem', { name: 'sidebar.archiveFolder' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      const cancel = dialog.getByRole('button', { name: 'common.cancel', exact: true })
      await cancel.focus()
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Alt']) {
        assert.equal((await press(key)).prevented, false, `${key} belongs to the modal interaction`)
        assert.equal(await cancel.evaluate((element) => element === document.activeElement), true)
      }
      assert.equal((await snapshot()).sidebarToggles, 0)
      await cancel.click()
      await dialog.waitFor({ state: 'hidden' })
      await outside.focus()
      assert.equal(await item('session:A').getAttribute('aria-current'), 'true')
      await page.setViewportSize({ width: 900, height: 660 })
      await item('header:brand').locator('svg[viewBox="12 4 31 28"]').waitFor()
      await item('header:brand').click()
      await item('header:collapse').waitFor()
      await page.keyboard.press('Escape')
      await item('header:brand').waitFor()
      await page.setViewportSize({ width: 1220, height: 800 })
      await item('header:collapse').waitFor()
      const final = await snapshot()
      assert.deepEqual(final.visibleMemberIds, ['B', 'C', 'A'])
      assert.deepEqual(final.notices, [])
      assert.deepEqual(final.unexpectedCalls, [])
      assert.deepEqual(final.unhandled, [])

      await item('session-action:new-folder').click()
      const folderName = dialog.getByRole('textbox', { name: 'sidebar.folderName' })
      await folderName.fill('  ')
      await folderName.press('Enter')
      assert.equal(await dialog.isVisible(), true)
      await folderName.fill('  新项目  ')
      await folderName.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      assert.equal(await dialog.isVisible(), true)
      await folderName.press('Enter')
      await dialog.waitFor({ state: 'hidden' })
      const newFolder = page.getByRole('button', { name: '新项目', exact: true })
      await newFolder.click({ button: 'right' })
      await folderMenu.getByRole('menuitem', { name: 'sidebar.pinFolder' }).click()
      await newFolder.click({ button: 'right' })
      await folderMenu.getByRole('menuitem', { name: 'sidebar.unpinFolder' }).waitFor()
      await folderMenu.getByRole('menuitem', { name: 'sidebar.archiveFolder' }).click()
      await dialog.getByRole('button', { name: 'sidebar.archiveConfirmAction' }).click()
      await newFolder.waitFor({ state: 'hidden' })
      assert.deepEqual((await snapshot()).archivedFolderTitles, ['新项目'])

      await page.evaluate(() => window.sidebarRenameProof.unmount())
      assert.deepEqual(errors, [])
    }
  )
})
