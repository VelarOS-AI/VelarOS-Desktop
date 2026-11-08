// 用途：必填 payload 与会话恢复同交付，坏后项/撤销不能提前发布草稿，worker 详情不丢真实结果。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/state/session/browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    const request = (method, input) => window.sessionPayloadProof.request(method, input);
    export const rendererIpc = {
      chat: {
        loadFolderRegistry: async () => ({ok:true, data:null}),
        loadStartupSessionState: () => request('startup', {}),
        loadAllSessionStates: () => request('all', {}),
        hasPendingExecutionInteraction: input => request('pending', input),
        loadWorkerThreadDetail: input => request('detail', input),
      },
      system: {
        openPath: () => window.sessionPayloadProof.unexpectedMain('system.openPath'),
        revealPath: () => window.sessionPayloadProof.unexpectedMain('system.revealPath'),
      },
    };
  `,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.sessionPayloadProof.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
}
function harness(page) {
  // Playwright 的对象传输会丢弃 __proto__；真实 IPC 载荷必须保留这个合法消息 ID。
  const proof = async (method, value) => {
    const result = await page.evaluate(
      ({ method, json }) =>
        JSON.stringify(
          window.sessionPayloadProof[method](json === undefined ? undefined : JSON.parse(json))
        ),
      { method, json: JSON.stringify(value) }
    )
    return result === undefined ? undefined : JSON.parse(result)
  }
  const snapshot = () => proof('snapshot')
  const complete = async (index, value) => {
    await page.evaluate(
      ({ index, json }) => window.sessionPayloadProof.complete(index, JSON.parse(json)),
      { index, json: JSON.stringify(value) }
    )
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  }
  const next = async (action) => {
    const index = (await snapshot()).requests.length
    await action()
    await page.waitForFunction(
      (index) => window.sessionPayloadProof.snapshot().requests.length > index,
      index
    )
    return { ...(await snapshot()).requests[index], index }
  }
  return { proof, snapshot, complete, next }
}

test(
  'hydrate validates the whole batch before publishing drafts and ignores a cancelled interaction reconciliation',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sessionPayloadProof)
      const { proof, snapshot, complete, next } = harness(page)
      const first = await proof('entry', { id: 'first' })
      const bad = await proof('entry', { id: 'bad', messageId: '__proto__' })
      assert.equal(Object.hasOwn(first.payloads, 'constructor'), true)
      assert.equal(Object.hasOwn(bad.payloads, '__proto__'), true)
      bad.payloads = Object.fromEntries([['__proto__', '{']])
      const initial = await next(() => proof('mount'))
      const all = await next(() =>
        complete(initial.index, { data: { activeEntry: null, sessionCount: 2 } })
      )
      await complete(all.index, { data: [first, bad] })
      await page.waitForFunction(() => window.sessionPayloadProof.snapshot().notices.length === 1)
      let state = await snapshot()
      assert.equal(state.hydrated, false)
      assert.deepEqual(state.sessions, [])
      assert.equal(state.drafts.first, null)
      assert.equal(state.drafts.bad, null)
      assert.deepEqual(state.queues.first.drafts, [])
      assert.deepEqual(state.queues.bad.drafts, [])
      await proof('unmount')

      for (const kind of ['queue', 'draft']) {
        const prefixId = `prefix-${kind}`
        const invalidId = `invalid-${kind}`
        const prefix = await proof('entry', { id: prefixId })
        const invalid = await proof('entry', { id: invalidId })
        const stored = JSON.parse(invalid.data)
        if (kind === 'queue') stored.composer.queue.drafts = null
        else stored.composer.draft.input = null
        invalid.data = JSON.stringify(stored)
        const notices = (await snapshot()).notices.length
        const startup = await next(() => proof('mount'))
        const batch = await next(() =>
          complete(startup.index, { data: { activeEntry: null, sessionCount: 2 } })
        )
        await complete(batch.index, { data: [prefix, invalid] })
        await page.waitForFunction(
          (notices) => window.sessionPayloadProof.snapshot().notices.length > notices,
          notices
        )
        const failed = await snapshot()
        assert.equal(failed.hydrated, false)
        assert.deepEqual(failed.sessions, [])
        assert.equal(
          failed.drafts[prefixId],
          null,
          `later bad ${kind} must not install the first draft`
        )
        assert.equal(failed.drafts[invalidId], null)
        assert.deepEqual(failed.queues[prefixId].drafts, [])
        assert.deepEqual(failed.queues[invalidId].drafts, [])
        await proof('unmount')
      }

      const cancelled = await proof('entry', { id: 'cancelled', awaitingInteraction: true })
      const staleStartup = await next(() => proof('mount'))
      const confirmation = await next(() =>
        complete(staleStartup.index, { data: { activeEntry: cancelled, sessionCount: 1 } })
      )
      const pendingCalls = (await snapshot()).requests
        .map((request, index) => ({ ...request, index }))
        .filter((request) => request.index >= confirmation.index && request.method === 'pending')
      assert.equal(pendingCalls.length, 2)
      await proof('unmount')
      const beforeLate = (await snapshot()).requests.length
      const beforeNotices = (await snapshot()).notices.length
      for (const pending of pendingCalls)
        await complete(pending.index, { data: { available: false } })
      state = await snapshot()
      assert.equal(state.drafts.cancelled, null)
      assert.deepEqual(state.queues.cancelled.drafts, [])
      assert.equal(state.hydrated, false)
      assert.equal(state.requests.length, beforeLate)
      assert.equal(state.notices.length, beforeNotices)

      const current = await proof('entry', { id: 'current', messageId: 'constructor' })
      const currentStartup = await next(() => proof('mount'))
      const currentAll = await next(() =>
        complete(currentStartup.index, { data: { activeEntry: current, sessionCount: 1 } })
      )
      await complete(currentAll.index, { data: [] })
      await page.waitForFunction(() => window.sessionPayloadProof.snapshot().hydrated)
      state = await snapshot()
      assert.equal(state.drafts.current.input, 'draft current')
      assert.equal(state.queues.current.drafts[0].value, 'queued draft current')
      assert.equal(
        state.sessions[0].messages[0].serialized.textBlocks[0],
        'main payload current 😀'
      )
      assert.deepEqual(
        state.sessions[0].workers[0].messages,
        [],
        'startup returns a real lazy worker summary'
      )
      assert.deepEqual(state.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'worker payload detail is validated before loaded state, with live messages and cancellation retaining ownership',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sessionPayloadProof)
      const { proof, snapshot, complete, next } = harness(page)
      await proof('entry', { id: 'A' })
      await proof('entry', { id: 'B' })
      const detailA = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      const responseA = await proof('workerResponse', 'A')
      assert.equal(Object.hasOwn(responseA.payloads, '__proto__'), true)
      await complete(detailA.index, { data: responseA })
      await page.waitForFunction(
        () => window.sessionPayloadProof.snapshot().detail?.loading === false
      )
      assert.equal(
        (await snapshot()).detail.messages[0].serialized.textBlocks[0],
        'worker payload A 😀'
      )

      const detailB = await next(() => proof('render', { sessionId: 'B' }))
      assert.deepEqual(
        (await snapshot()).detail.messages,
        [],
        'the same thread id in a new session cannot expose the old body'
      )
      const responseB = await proof('workerResponse', 'B')
      await complete(detailB.index, {
        data: { ...responseB, payloads: Object.fromEntries([['__proto__', '{']]) },
      })
      await page.waitForFunction(() => window.sessionPayloadProof.snapshot().detail?.failed)
      assert.deepEqual((await snapshot()).detail.messages, [])

      const cachedA = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      await complete(cachedA.index, { data: responseA })
      const otherThread = await next(() => proof('render', { threadId: 'other-thread' }))
      const otherResponse = await proof('workerResponse', { id: 'A', threadId: 'other-thread' })
      await complete(otherThread.index, { data: otherResponse })
      const cachedAgain = await next(() => proof('render', { threadId: 'same-thread' }))
      assert.equal(
        (await snapshot()).detail.messages[0].serialized.textBlocks[0],
        'worker payload A 😀',
        'same-session threads retain their valid cached details'
      )
      await complete(cachedAgain.index, { data: { workerThread: null, payloads: {} } })
      assert.deepEqual(
        (await snapshot()).detail.messages,
        [],
        'a confirmed missing thread replaces its prior cached body'
      )

      const liveRequest = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      await proof('render', { liveText: 'new live result' })
      await complete(liveRequest.index, { data: responseA })
      assert.equal((await snapshot()).detail.messages[0].blocks[0].text, 'new live result')
      assert.equal((await snapshot()).detail.failed, false)

      const absent = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      await complete(absent.index, { data: { workerThread: null, payloads: responseA.payloads } })
      await page.waitForFunction(() => window.sessionPayloadProof.snapshot().detail?.failed)
      const missing = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      await complete(missing.index, { data: { workerThread: null, payloads: {} } })
      await page.waitForFunction(
        () => window.sessionPayloadProof.snapshot().detail?.loading === false
      )
      assert.equal((await snapshot()).detail.failed, false)
      assert.deepEqual((await snapshot()).detail.messages, [])

      const closed = await next(() => proof('mount', { mode: 'detail', sessionId: 'A' }))
      await proof('unmount')
      await complete(closed.index, { reject: 'late detail rejection' })
      assert.equal((await snapshot()).detail, null)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'the actual worker editor caller keeps one session body from appearing in another same-id thread',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sessionPayloadProof)
      const { proof, snapshot, complete, next } = harness(page)
      await proof('entry', { id: 'A' })
      await proof('entry', { id: 'B' })
      const initial = await next(() => proof('mount', { mode: 'worker', sessionId: 'A' }))
      await complete(initial.index, { data: await proof('workerResponse', 'A') })
      await page.getByText('worker payload A 😀', { exact: true }).waitFor()
      const invalidB = await next(() => proof('render', { sessionId: 'B' }))
      const responseB = await proof('workerResponse', 'B')
      await complete(invalidB.index, {
        data: { ...responseB, payloads: Object.fromEntries([['__proto__', '{']]) },
      })
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByRole('alert').textContent(), 'chat.workerThreadDetailLoadFailed')
      assert.equal(await page.getByText('worker payload A 😀', { exact: true }).count(), 0)
      const restoredA = await next(() => proof('render', { sessionId: 'A' }))
      await complete(restoredA.index, { data: await proof('workerResponse', 'A') })
      await page.getByText('worker payload A 😀', { exact: true }).waitFor()
      const oldB = await next(() => proof('render', { sessionId: 'B' }))
      assert.equal(await page.getByText('worker payload A 😀', { exact: true }).count(), 0)
      const newA = await next(() => proof('render', { sessionId: 'A' }))
      await complete(oldB.index, { data: await proof('workerResponse', 'B') })
      assert.equal(
        await page.getByText('worker payload B 😀', { exact: true }).count(),
        0,
        'old-session delivery cannot appear after ABA'
      )
      await complete(newA.index, { data: await proof('workerResponse', 'A') })
      await page.getByText('worker payload A 😀', { exact: true }).waitFor()
      assert.deepEqual((await snapshot()).unexpectedMainCalls, [])
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
