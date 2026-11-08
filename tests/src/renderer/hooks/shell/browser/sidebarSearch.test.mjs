// 用途：真实 React 搜索结果遵循 folder/member 身份、错误和当前查询生命周期。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/shell/browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = {
      chat: { searchSessions: input => window.sidebarSearchProof.request(input) },
      system: { setSystemWorkspaceActive: member => window.sidebarSearchProof.workspace(member) },
    };
  `,
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
}

function group(snippet, sessionId = 'B', folderId = 'folder') {
  return {
    sessionId,
    folderId,
    title: 'Hit B',
    createdAt: 1,
    updatedAt: 2,
    topScore: 1,
    matches: [
      { messageId: 'message', messageIndex: 42, snippet, timestamp: 1, role: 'user', score: 1 },
    ],
  }
}

test(
  'sidebar search preserves identity, unknown metadata, failures and request ownership in real React',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sidebarSearchProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.sidebarSearchProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const mount = (options) => proof('mount', options)
      const input = () => page.getByRole('textbox', { name: 'sidebar.sessionSearchAriaLabel' })
      const hit = () => page.getByRole('button', { name: /Hit B/ })
      const complete = (index, value) =>
        page.evaluate(({ index, value }) => window.sidebarSearchProof.complete(index, value), {
          index,
          value,
        })
      const nextRequest = async (query) => {
        const count = (await snapshot()).requests.length
        await input().fill(query)
        await page.waitForFunction(
          (count) => window.sidebarSearchProof.snapshot().requests.length > count,
          count
        )
        const state = await snapshot()
        assert.equal(state.requests[count].input.query, query)
        return count
      }
      const show = async (index, snippet) => {
        await complete(index, { groups: [group(snippet)] })
        await page.getByText(snippet, { exact: true }).waitFor()
      }

      await mount({ missingB: true })
      assert.equal((await snapshot()).requests.length, 0, 'empty browse does not read history')
      const first = await nextRequest('needle')
      await show(first, 'needle metadata arrives later')
      assert.equal(
        await hit().isDisabled(),
        true,
        'unknown member remains visible without a fabricated target'
      )
      assert.equal(await hit().getAttribute('aria-current'), null, 'A is current, B is the hit')
      await proof('addB')
      assert.equal(await hit().isEnabled(), true)
      await hit().click()
      await page.waitForFunction(() => window.sidebarSearchProof.snapshot().activeMember === 'B')
      let state = await snapshot()
      assert.deepEqual(state.selections, [['folder', 'B']])
      assert.deepEqual(state.flushed, ['B'])
      assert.deepEqual(state.io, ['B'])
      assert.equal(state.navigations, 1)
      await proof('open', true)
      const current = await nextRequest('current')
      await show(current, 'current member proof')
      assert.equal(await hit().getAttribute('aria-current'), 'true')

      for (const [kind, message] of [
        ['failure', 'search IO failure'],
        ['reject', 'search transport failure'],
      ]) {
        const failed = await nextRequest(kind)
        await complete(failed, { [kind]: message })
        await page.getByRole('alert').getByText(message, { exact: true }).waitFor()
        assert.equal(
          await page.getByText('sidebar.sessionSearchNoResults', { exact: true }).count(),
          0
        )
        const count = (await snapshot()).requests.length
        await page.getByRole('button', { name: 'sidebar.sessionSearchRetry', exact: true }).click()
        await page.waitForFunction(
          (count) => window.sidebarSearchProof.snapshot().requests.length > count,
          count
        )
        assert.equal((await snapshot()).requests[count].input.query, kind)
        await show(count, `recovered ${kind}`)
      }

      const oldA = await nextRequest('alpha')
      const middle = await nextRequest('beta')
      const latestA = await nextRequest('alpha')
      await show(latestA, 'current alpha result')
      await complete(middle, { reject: 'obsolete beta error' })
      await complete(oldA, { groups: [group('obsolete alpha result')] })
      await page.evaluate(() => Promise.resolve())
      assert.equal(await page.getByText('current alpha result', { exact: true }).count(), 1)
      assert.equal(await page.getByRole('alert').count(), 0)
      const beforeChange = (await snapshot()).requests.length
      await input().fill('changed')
      assert.equal(
        await page.getByText('current alpha result', { exact: true }).count(),
        0,
        'query render cannot display old results with new highlighting'
      )
      await page.waitForFunction(
        (count) => window.sidebarSearchProof.snapshot().requests.length > count,
        beforeChange
      )
      await complete(beforeChange, { groups: [] })
      await page.getByText('sidebar.sessionSearchNoResults', { exact: true }).waitFor()

      await input().evaluate((element) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(element, 'cancel-before-io')
        element.dispatchEvent(new Event('input', { bubbles: true }))
        window.sidebarSearchProof.open(false)
      })
      await proof('open', true)
      const closing = await nextRequest('closing')
      assert.equal(
        (await snapshot()).requests.some(({ input }) => input.query === 'cancel-before-io'),
        false
      )
      await proof('open', false)
      await proof('open', true)
      assert.equal(await input().inputValue(), '')
      const reopening = await nextRequest('closing')
      await complete(closing, { groups: [group('obsolete closed result')] })
      await show(reopening, 'reopened result')
      assert.equal(await page.getByText('obsolete closed result', { exact: true }).count(), 0)
      const unmounting = await nextRequest('unmounting')
      await proof('unmount')
      await complete(unmounting, { reject: 'obsolete unmounted error' })
      await mount()
      assert.equal(await page.getByRole('alert').count(), 0)
      assert.equal(await input().inputValue(), '')

      const beforeWrongTuple = await snapshot()
      await page.evaluate(() => window.sidebarSearchProof.select('other', 'B'))
      assert.deepEqual(
        await snapshot(),
        beforeWrongTuple,
        'real selection owner rejects a mismatched folder/member tuple'
      )
      await proof('moveB')
      const beforeMovedTuple = await snapshot()
      await page.evaluate(() => window.sidebarSearchProof.select('folder', 'B'))
      assert.deepEqual(
        await snapshot(),
        beforeMovedTuple,
        'a result cannot select its member after that member moved to another folder'
      )
      await page.evaluate(() => window.sidebarSearchProof.select('other', 'B'))
      state = await snapshot()
      assert.equal(state.activeFolderId, 'other')
      assert.equal(state.activeMember, 'B')
      assert.equal(state.bumps, beforeMovedTuple.bumps + 1)
      assert.deepEqual(state.flushed, [...beforeMovedTuple.flushed, 'B'])
      assert.deepEqual(state.io, [...beforeMovedTuple.io, 'B'])
      await proof('unmount')
      assert.deepEqual(errors, [])
    })
  }
)
