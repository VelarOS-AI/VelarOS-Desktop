// 用途：真实 React 验证分页同步准入和显示状态共享请求身份，旧 scope/finally 不释放新请求。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/runtime/paging-browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpc = { chat: { loadOlderMessages: input => window.messagePagingProof.request(input) } };',
}

test(
  'message paging keeps request ownership across reentry, layout scope changes, ABA and unmount',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.messagePagingProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.messagePagingProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const complete = (index, value) =>
        page.evaluate(({ index, value }) => window.messagePagingProof.complete(index, value), {
          index,
          value,
        })
      const loading = (value) =>
        page.waitForFunction(
          (value) => window.messagePagingProof.snapshot().isLoading === value,
          value
        )
      const next = async (perform) => {
        const count = (await snapshot()).requests.length
        await perform()
        await page.waitForFunction(
          (count) => window.messagePagingProof.snapshot().requests.length > count,
          count
        )
        return { index: count, ...(await snapshot()).requests[count] }
      }
      const session = (state, id) => state.sessions.find((session) => session.id === id)

      await proof('mount')
      await proof('capture', 'old-A')
      const oldA = await next(() => proof('load', 2))
      assert.equal(
        (await snapshot()).requests.length,
        1,
        'two same-stack calls admit one real IPC request'
      )
      assert.equal(oldA.input.sessionId, 'A')
      assert.equal(oldA.input.branchId, 'branch-A')
      assert.equal(oldA.input.beforeIndex, 40)
      await loading(true)
      const oldB = await next(() => proof('render', { sessionId: 'B', autoLoad: true }))
      const currentA = await next(() => proof('render', { sessionId: 'A', autoLoad: true }))
      await complete(oldA.index, { ids: ['A-obsolete'] })
      await complete(oldB.index, { reject: 'obsolete B failure' })
      await loading(true)
      const beforeReentry = (await snapshot()).requests.length
      await proof('invoke', 'old-A')
      await proof('load', 2)
      assert.equal(
        (await snapshot()).requests.length,
        beforeReentry,
        'old cleanup/finally cannot release the current A request'
      )
      const olderSerialized = {
        role: 'assistant',
        textBlocks: ['real older payload 😀'],
        toolCalls: [],
      }
      await complete(currentA.index, {
        ids: ['A-old', 'A-old', 'A-current'],
        payloads: { 'A-old': JSON.stringify(olderSerialized) },
      })
      await loading(false)
      let state = await snapshot()
      assert.deepEqual(session(state, 'A').messages, ['A-old', 'A-current'])
      assert.deepEqual(session(state, 'A').serialized['A-old'], olderSerialized)
      assert.deepEqual(session(state, 'A').paging, { loadedFromIndex: 20, totalCount: 41 })
      assert.deepEqual(session(state, 'B').messages, ['B-current'])

      const staleBranch = await next(() => proof('load'))
      await proof('changeSession', { id: 'A', branchId: 'new-branch' })
      await complete(staleBranch.index, {
        ids: ['wrong-branch'],
        loadedFromIndex: 0,
        hasMore: false,
      })
      await loading(false)
      assert.deepEqual(session(await snapshot(), 'A').messages, ['A-old', 'A-current'])
      const staleCursor = await next(() => proof('load'))
      assert.equal(staleCursor.input.branchId, 'new-branch')
      assert.equal(staleCursor.input.beforeIndex, 20)
      await proof('changeSession', { id: 'A', loadedFromIndex: 10 })
      await complete(staleCursor.index, {
        ids: ['wrong-cursor'],
        loadedFromIndex: 0,
        hasMore: false,
      })
      await loading(false)
      assert.equal(session(await snapshot(), 'A').paging.loadedFromIndex, 10)
      const finalPage = await next(() => proof('load'))
      assert.equal(finalPage.input.beforeIndex, 10)
      await complete(finalPage.index, { ids: ['A-first'], loadedFromIndex: 0, hasMore: false })
      await loading(false)
      state = await snapshot()
      assert.equal(session(state, 'A').paging, null)
      assert.deepEqual(session(state, 'A').messages, ['A-first', 'A-old', 'A-current'])
      const countAfterEnd = state.requests.length
      await proof('load', 2)
      assert.equal(
        (await snapshot()).requests.length,
        countAfterEnd,
        'a completed timeline does not issue another read'
      )

      const failed = await next(() => proof('render', { sessionId: 'B', autoLoad: true }))
      await complete(failed.index, { failure: 'disk read failed' })
      await loading(false)
      assert.deepEqual(session(await snapshot(), 'B').messages, ['B-current'])
      const rejected = await next(() => proof('load'))
      await complete(rejected.index, { reject: 'transport failed' })
      await loading(false)
      const retry = await next(() => proof('load'))
      await complete(retry.index, { ids: ['B-old'], loadedFromIndex: 20 })
      await loading(false)
      assert.deepEqual(session(await snapshot(), 'B').messages, ['B-old', 'B-current'])
      await proof('capture', 'closed-B')
      const leaving = await next(() => proof('load'))
      const beforeClose = session(await snapshot(), 'B')
      await proof('unmount')
      const requestCount = (await snapshot()).requests.length
      await proof('invoke', 'closed-B')
      assert.equal(
        (await snapshot()).requests.length,
        requestCount,
        'unmounted callbacks cannot reacquire paging'
      )
      await complete(leaving.index, {
        ids: ['B-after-unmount'],
        loadedFromIndex: 0,
        hasMore: false,
      })
      assert.deepEqual(session(await snapshot(), 'B'), beforeClose)
      await page.evaluate(() => Promise.resolve())
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'an uncommitted suspended member render does not revoke the committed paging request',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.messagePagingProof)
      await page.evaluate(() => {
        window.messagePagingProof.mount()
        window.messagePagingProof.load()
      })
      await page.waitForFunction(() => window.messagePagingProof.snapshot().requests.length === 1)
      await page.evaluate(() =>
        window.messagePagingProof.transition({ sessionId: 'B', suspend: true })
      )
      await page.waitForFunction(() =>
        window.messagePagingProof.snapshot().suspendedRenders.includes('B')
      )
      assert.equal(await page.locator('section[aria-label="A"]').isVisible(), true)
      await page.evaluate(() =>
        window.messagePagingProof.complete(0, { ids: ['committed-A-page'] })
      )
      await page.waitForFunction(() =>
        window.messagePagingProof
          .snapshot()
          .sessions.find((session) => session.id === 'A')
          .messages.includes('committed-A-page')
      )
      await page.evaluate(() =>
        window.messagePagingProof.render({ sessionId: 'A', suspend: false, autoLoad: false })
      )
      await page.evaluate(() => window.messagePagingProof.load())
      await page.waitForFunction(() => window.messagePagingProof.snapshot().requests.length === 2)
      assert.equal(
        (await page.evaluate(() => window.messagePagingProof.snapshot())).requests[1].input
          .beforeIndex,
        20
      )
      await page.evaluate(() =>
        window.messagePagingProof.complete(1, {
          ids: ['A-first'],
          loadedFromIndex: 0,
          hasMore: false,
        })
      )
      await page.waitForFunction(() => !window.messagePagingProof.snapshot().isLoading)
      await page.evaluate(() => window.messagePagingProof.unmount())
      assert.deepEqual(errors, [])
    })
  }
)
