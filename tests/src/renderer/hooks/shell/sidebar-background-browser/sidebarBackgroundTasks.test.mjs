// 用途：真实侧栏后台任务的错误、成员/请求身份与订阅释放，真实终止后重读当前已提交成员。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/shell/sidebar-background-browser/index.html'
const boundaryModules = {
  '@/contexts/GlobalMessageContext': `
    export function useGlobalMessage() { return window.sidebarBackgroundProof.message }
  `,
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { chat: {
      listBackgroundTasks: (sessionIds, options) => window.sidebarBackgroundProof.request('list', {sessionIds, options}),
      onBackgroundTasksChanged: listener => window.sidebarBackgroundProof.subscribe(listener),
      terminateSessionBackgroundTasks: sessionId => window.sidebarBackgroundProof.request('terminate', {sessionId}),
    } };
  `,
}

const task = (id, sessionId = 'A') => ({
  id,
  sessionId,
  runId: `run-${id}`,
  command: 'node task.js',
  cwd: '/workspace',
  pid: 123,
  status: 'running',
  startedAt: 1000,
  updatedAt: 1000,
  logPath: null,
  ports: [],
  reason: null,
  terminateCommand: null,
  forceTerminateCommand: null,
  fallbackTerminateCommand: null,
  requested: true,
  autoStarted: false,
})
const event = (sessionId) => ({
  kind: 'velaros.systemBackgroundTasksChanged',
  changeKind: 'recorded',
  sessionId,
  taskIds: ['task'],
  changedAt: 1000,
})

function harness(page) {
  const proof = (method, value) =>
    page.evaluate(({ method, value }) => window.sidebarBackgroundProof[method](value), {
      method,
      value,
    })
  const snapshot = () => proof('snapshot')
  const complete = async (index, value) => {
    await page.evaluate(
      ({ index, value }) => window.sidebarBackgroundProof.complete(index, value),
      { index, value }
    )
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  }
  const next = async (action) => {
    const index = (await snapshot()).requests.length
    await action()
    await page.waitForFunction(
      (index) => window.sidebarBackgroundProof.snapshot().requests.length > index,
      index
    )
    return { index, ...(await snapshot()).requests[index] }
  }
  const state = (expected) =>
    page.waitForFunction((expected) => {
      const current = window.sidebarBackgroundProof.snapshot().state
      return JSON.stringify(current) === JSON.stringify(expected)
    }, expected)
  return { proof, snapshot, complete, next, state }
}

test(
  'sidebar reads keep exact members and known facts through errors, scope changes and disposal',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sidebarBackgroundProof)
      const { proof, snapshot, complete, next, state } = harness(page)
      const first = await next(() => proof('mount', { ids: [' A '] }))
      assert.deepEqual(first.input, { sessionIds: [' A '], options: { onlyRunning: true } })
      await complete(first.index, { data: [task('first', ' A ')] })
      await state({ running: [' A '], error: null })
      for (const kind of ['failure', 'reject']) {
        const read = await next(() => proof('refresh'))
        await complete(read.index, { [kind]: `${kind} reading tasks` })
        await state({ running: [' A '], error: `${kind} reading tasks` })
      }

      const firstA = await next(() => proof('render', { ids: ['A'] }))
      await complete(firstA.index, { data: [task('first-A')] })
      await state({ running: ['A'], error: null })
      const obsolete = await next(() => proof('refresh'))
      const currentB = await next(() => proof('render', { ids: ['B'] }))
      await state({ running: [], error: null })
      const count = (await snapshot()).requests.length
      await proof('emitCaptured', { index: 0, event: event(' A ') })
      assert.equal(
        (await snapshot()).requests.length,
        count,
        'released subscription cannot restart reads'
      )
      await complete(currentB.index, { data: [task('B', 'B')] })
      await state({ running: ['B'], error: null })
      const currentA = await next(() => proof('render', { ids: ['A'] }))
      await complete(currentA.index, { data: [task('A')] })
      await complete(obsolete.index, { reject: 'late old member read' })
      await state({ running: ['A'], error: null })
      const afterAba = (await snapshot()).requests.length
      await proof('emitCaptured', { index: 1, event: event('A') })
      assert.equal(
        (await snapshot()).requests.length,
        afterAba,
        'an old A subscription stays revoked after ABA'
      )

      const committedRead = await next(() => proof('refresh'))
      const beforeTransition = (await snapshot()).requests.length
      await proof('transition', { ids: ['B'], suspend: true })
      await page.waitForFunction(
        () => window.sidebarBackgroundProof.snapshot().suspended.length > 0
      )
      assert.equal((await snapshot()).requests.length, beforeTransition)
      await complete(committedRead.index, { data: [] })
      await state({ running: [], error: null })
      await proof('recover')
      assert.equal(
        (await snapshot()).requests.length,
        beforeTransition,
        'discarded render cannot revoke the committed read'
      )

      const disabling = await next(() => proof('refresh'))
      await proof('render', { collapsed: true })
      assert.equal((await snapshot()).listeners, 0)
      await complete(disabling.index, { data: [task('too-late')] })
      await state({ running: [], error: null })
      const disabledCount = (await snapshot()).requests.length
      await proof('refresh')
      await proof('render', { collapsed: false, ids: [] })
      await proof('refresh')
      assert.equal(
        (await snapshot()).requests.length,
        disabledCount,
        'disabled and empty rosters perform no IPC'
      )
      assert.equal((await snapshot()).listeners, 0)
      const closing = await next(() => proof('render', { ids: ['B'] }))
      await proof('unmount')
      await complete(closing.index, { reject: 'after unmount' })
      assert.equal((await snapshot()).listeners, 0)

      const strictStart = (await snapshot()).requests.length
      await proof('mount', { strict: true })
      const strictReads = (await snapshot()).requests
        .map((read, index) => ({ ...read, index }))
        .slice(strictStart)
      assert.equal(strictReads.length > 0, true)
      for (const read of strictReads.slice(0, -1))
        await complete(read.index, { failure: 'released strict-mode read' })
      await complete(strictReads.at(-1).index, { data: [task('strict')] })
      await state({ running: ['A'], error: null })
      assert.equal((await snapshot()).listeners, 1)
      await proof('unmount')
      const final = await snapshot()
      assert.equal(final.listeners, 0)
      assert.deepEqual(final.unhandled, [])
      assert.deepEqual(final.unexpectedCalls, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'the real sidebar preserves stop controls on read failure and refreshes the current roster after a real stop receipt',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.sidebarBackgroundProof)
      const { proof, snapshot, complete, next } = harness(page)
      const row = (id) =>
        page
          .locator(`[data-sidebar-session-keyboard-item="session:folder:member:${id}"]`)
          .locator('..')
      const stop = (id) =>
        row(id).getByRole('button', { name: 'Stop background tasks', exact: true })
      const initial = await next(() => proof('mount', { mode: 'list', ids: ['A', 'B'] }))
      assert.equal(Object.hasOwn(initial.input.options, 'limit'), false)
      await complete(initial.index, { data: [task('A')] })
      await stop('A').waitFor()
      assert.equal(await stop('B').count(), 0)
      const failed = await next(() => proof('emit', event('B')))
      await complete(failed.index, { failure: 'Task list is unavailable' })
      await page.getByRole('alert').getByText('Task list is unavailable', { exact: true }).waitFor()
      assert.equal(await stop('A').count(), 1, 'a failed read cannot erase confirmed running work')
      const beforeMetadata = (await snapshot()).requests.length
      await proof('render', { titleSuffix: ' updated' })
      assert.equal(
        (await snapshot()).requests.length,
        beforeMetadata,
        'member metadata does not create a new task scope'
      )
      await proof('render', { ids: ['B', 'A'] })
      assert.equal(
        (await snapshot()).requests.length,
        beforeMetadata,
        'member order is not a new task scope'
      )
      assert.equal(await stop('A').count(), 1)
      const retry = await next(() =>
        page.getByRole('alert').getByRole('button', { name: 'Refresh', exact: true }).click()
      )
      assert.deepEqual(new Set(retry.input.sessionIds), new Set(['A', 'B']))
      assert.deepEqual(retry.input.options, { onlyRunning: true })
      const tasks = [
        ...Array.from({ length: 20 }, (_, index) => task(`A-${index}`)),
        task('older-B', 'B'),
      ]
      await complete(retry.index, { data: tasks })
      await stop('B').waitFor()
      assert.equal(await page.getByRole('alert').count(), 0)
      const beforeUnrelated = (await snapshot()).requests.length
      await proof('emit', event('C'))
      await proof('emit', event(null))
      assert.equal((await snapshot()).requests.length, beforeUnrelated)

      await row('A').hover()
      const stopping = await next(() => stop('A').click())
      assert.equal(stopping.method, 'terminate')
      assert.deepEqual(stopping.input, { sessionId: 'A' })
      const changedRoster = await next(() => proof('render', { ids: ['B'] }))
      await complete(changedRoster.index, { failure: 'New roster is not yet known' })
      await page
        .getByRole('alert')
        .getByText('New roster is not yet known', { exact: true })
        .waitFor()
      assert.equal(await stop('B').count(), 0, 'a new scope cannot borrow the old scope facts')
      const afterStop = await next(() => complete(stopping.index, { data: { terminatedCount: 1 } }))
      assert.equal(afterStop.method, 'list')
      assert.deepEqual(
        afterStop.input.sessionIds,
        ['B'],
        'a completed stop refreshes the currently committed list'
      )
      await complete(afterStop.index, { data: [task('B', 'B')] })
      await stop('B').waitFor()
      assert.equal(await stop('A').count(), 0)
      assert.equal((await snapshot()).notices[0].title, 'Stopped 1 background tasks.')
      await proof('unmount')
      const final = await snapshot()
      assert.equal(final.listeners, 0)
      assert.deepEqual(final.unhandled, [])
      assert.deepEqual(final.unexpectedCalls, [])
      assert.deepEqual(errors, [])
    })
  }
)
