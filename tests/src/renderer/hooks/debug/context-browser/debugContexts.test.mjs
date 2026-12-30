import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const Alpha = '734522fd-bd23-4db0-912d-274fc5818957'
const Beta = 'db808a3d-ad3c-4ff2-a324-bd99becebf8c'
const contexts = [Alpha, Beta].map((id, index) => ({
  id,
  personId: null,
  createdAt: index,
  isCurrent: index === 1,
}))
const tracePage = (contextId, sequence) => ({
  contextId,
  contexts,
  sessionId: 'session',
  omitted: 0,
  branches: [{ sessionId: contextId, kind: 'agent', status: 'closed' }],
  turns: (Array.isArray(sequence) ? sequence : [sequence]).map((sequence) => ({
    sequence,
    response: 'accepted',
    executions: [],
    agents: [],
    message: contextId,
  })),
})

test('debug context changes discard delayed pages and read details from the actual page context', {
  timeout: 30000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/hooks/debug/context-browser/index.html',
      boundaryModules: {
        '@/ipc':
          'export const rendererIpc={chat:{getDebugTrace:input=>window.debugContextProof.request(input)}};',
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      const snapshot = () => page.evaluate(() => window.debugContextProof.snapshot())
      const waitRequests = (count) =>
        page.waitForFunction(
          (count) => window.debugContextProof?.snapshot().requests.length >= count,
          count
        )
      const complete = (id, data) =>
        page.evaluate(({ id, data }) => window.debugContextProof.complete(id, data), { id, data })
      await waitRequests(1)
      await complete(0, tracePage(Alpha, [10, 20, 30]))
      await page.waitForFunction(
        (id) => document.querySelector('[data-context]').textContent === id,
        Alpha
      )
      await page.evaluate(() => window.debugContextProof.advance())
      await waitRequests(2)
      assert.deepEqual((await snapshot()).requests[1].cursor, { contextId: Alpha, sequence: 20 })
      await page.evaluate((id) => window.debugContextProof.select(id), Beta)
      await waitRequests(3)
      await complete(2, tracePage(Beta, 10))
      await page.waitForFunction(
        (id) => document.querySelector('[data-context]').textContent === id,
        Beta
      )
      await complete(1, tracePage(Alpha, 40))
      let state = await snapshot()
      assert.equal(state.page.contextId, Beta)
      assert.deepEqual(
        state.page.turns.map(({ sequence }) => sequence),
        [10]
      )
      assert.deepEqual(
        state.branches.map(({ sessionId }) => sessionId),
        [Beta]
      )

      await page.evaluate(() => window.debugContextProof.detail())
      await waitRequests(4)
      assert.equal((await snapshot()).requests[3].contextId, Beta)
      await page.evaluate(() => window.debugContextProof.select(null))
      await waitRequests(5)
      assert.equal((await snapshot()).requests[4].contextId, undefined)
      await complete(4, tracePage(Alpha, 10))
      await waitRequests(6)
      assert.equal((await snapshot()).requests[5].contextId, Alpha)
      await complete(3, tracePage(Beta, 10))
      await complete(5, tracePage(Alpha, 10))
      await page.waitForFunction(
        (id) => document.querySelector('[data-detail]').textContent === id,
        Alpha
      )
      state = await snapshot()
      assert.equal(state.page.contextId, Alpha)
      assert.equal(state.error, null)
      assert.deepEqual(errors, [])
    }
  )
})

test('a slow active trace shows the latest batch first and refreshes an open response on completion', {
  timeout: 30000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/hooks/debug/context-browser/index.html',
      boundaryModules: {
        '@/ipc':
          'export const rendererIpc={chat:{getDebugTrace:input=>window.debugContextProof.request(input)}};',
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      const snapshot = () => page.evaluate(() => window.debugContextProof.snapshot())
      const waitRequests = (count) =>
        page.waitForFunction(
          (count) => window.debugContextProof?.snapshot().requests.length >= count,
          count
        )
      const complete = (id, data) =>
        page.evaluate(({ id, data }) => window.debugContextProof.complete(id, data), { id, data })

      await waitRequests(1)
      assert.equal((await snapshot()).requests[0].recentBefore, 0)
      const latest = tracePage(Alpha, [40, 50])
      latest.omitted = 3
      await complete(0, latest)
      await waitRequests(2)
      await page.waitForFunction(() => window.debugContextProof.snapshot().page?.turns.length === 2)
      assert.equal((await snapshot()).requests[1].recentBefore, 40)
      const older = tracePage(Alpha, [10, 20, 30])
      older.turns[0].response = null
      await complete(1, older)
      await page.waitForFunction(() => window.debugContextProof.snapshot().page?.turns.length === 5)
      await page.evaluate(() => window.debugContextProof.detail())
      await waitRequests(3)
      await complete(2, older)
      await page.evaluate(() => window.debugContextProof.advance())
      await waitRequests(4)
      await complete(3, tracePage(Alpha, [10, 20, 30, 40, 50]))
      await waitRequests(5)
      assert.equal((await snapshot()).requests[4].detailSequence, 10)
      const final = tracePage(Alpha, [10])
      final.turns[0].message = 'received'
      await complete(4, final)
      await page.waitForFunction(
        () => document.querySelector('[data-detail]').textContent === 'received'
      )
      assert.deepEqual(errors, [])
    }
  )
})
