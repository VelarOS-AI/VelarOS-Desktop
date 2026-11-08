// 用途：真实 React 下任务的读取归当前提交 scope，操作事实不被页面切换改写。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/tasks/background/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { chat: {
    listBackgroundTasks: (sessionIds, options) => window.taskProof.request('list', {sessionIds, options}),
    terminateBackgroundTask: (sessionId, id, options) => window.taskProof.request('terminate', {sessionId, id, options}),
    onBackgroundTasksChanged: listener => window.taskProof.subscribe(listener),
  } };`,
  '@/hooks/chat/runtime/hooks/useChat': `import { useContext } from 'react';
    export function useChatSessionList() { return useContext(window.taskProofRosterContext) }`,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.taskProof.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
}
const task = (id, sessionId = 'A') => ({
  id,
  runId: `run-${id}`,
  sessionId,
  command: `command ${id}`,
  cwd: '/workspace',
  pid: 123,
  logPath: null,
  ports: [],
  reason: null,
  terminateCommand: null,
  forceTerminateCommand: null,
  fallbackTerminateCommand: null,
  requested: true,
  autoStarted: false,
  status: 'running',
  startedAt: 1000,
  updatedAt: 1000,
})
const terminated = {
  terminated: false,
  statusAfter: 'unknown',
  message: 'Exit cleanup remains owned',
}

function harness(page) {
  const proof = (method, value) =>
    page.evaluate(({ method, value }) => window.taskProof[method](value), { method, value })
  const snapshot = () => proof('snapshot')
  const complete = async (index, value) => {
    await page.evaluate(({ index, value }) => window.taskProof.complete(index, value), {
      index,
      value,
    })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  }
  const next = async (action) => {
    const index = (await snapshot()).requests.length
    await action()
    await page.waitForFunction(
      (index) => window.taskProof.snapshot().requests.length > index,
      index
    )
    return { ...(await snapshot()).requests[index], index }
  }
  const state = (expected) =>
    page.waitForFunction((expected) => {
      const current = window.taskProof.snapshot().state
      return Object.entries(expected).every(
        ([key, value]) => JSON.stringify(current?.[key]) === JSON.stringify(value)
      )
    }, expected)
  const done = (label) =>
    page.waitForFunction(
      (label) => window.taskProof.snapshot().operations[label]?.status === 'fulfilled',
      label
    )
  return { proof, snapshot, complete, next, state, done }
}

test(
  'task reads own scope and request, termination refreshes the committed page, and failures stay visible',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.taskProof)
      const { proof, snapshot, complete, next, state, done } = harness(page)
      const oldA = await next(() => proof('mount'))
      const priorA = await next(() => proof('call', { method: 'refresh', label: 'prior-A' }))
      const oldB = await next(() => proof('render', { ids: ['B'] }))
      const beforeEmpty = (await snapshot()).requests.length
      await proof('render', { ids: [] })
      await state({ ids: [], loading: false, error: null })
      assert.equal(
        (await snapshot()).requests.length,
        beforeEmpty,
        'empty scope must not ask Main for its window default'
      )
      await complete(oldA.index, { data: [task('obsolete-A')] })
      await complete(oldB.index, { reject: 'obsolete B failure' })
      assert.deepEqual((await snapshot()).state, { ids: [], loading: false, error: null })
      assert.deepEqual((await snapshot()).notices, [])

      const newA = await next(() => proof('render', { ids: ['A'] }))
      await complete(priorA.index, { data: [task('A-before-ABA')] })
      await state({ ids: [], loading: true, error: null })
      await proof('capture', 'old-A')
      const newerA = await next(() => proof('call', { method: 'refresh', label: 'refresh-A' }))
      await complete(newA.index, { data: [task('older-A')] })
      await state({ ids: [], loading: true })
      await complete(newerA.index, { data: [task('current-A')] })
      await state({ ids: ['current-A'], loading: false })
      const changed = await next(() => proof('changed'))
      await complete(changed.index, { failure: 'task change read failed' })
      await state({ ids: ['current-A'], error: 'task change read failed', loading: false })

      const stopA = await next(() =>
        proof('call', { method: 'terminate', args: [task('current-A')], label: 'stop-A' })
      )
      assert.equal(stopA.input.sessionId, 'A')
      const firstB = await next(() => proof('render', { ids: ['B'] }))
      const stopRefresh = await next(() => complete(stopA.index, { data: terminated }))
      assert.deepEqual(stopRefresh.input.sessionIds, ['B'])
      await complete(firstB.index, { data: [task('older-B', 'B')] })
      await state({ ids: [], loading: true })
      await complete(stopRefresh.index, { data: [task('current-B', 'B')] })
      await done('stop-A')
      assert.equal(
        (await snapshot()).operations['stop-A'].value,
        true,
        'real receipt stays successful even when termination status is unknown'
      )
      await state({ ids: ['current-B'], loading: false })
      const beforeStale = (await snapshot()).requests.length
      await proof('call', { method: 'refresh', label: 'old-refresh', from: 'old-A' })
      await done('old-refresh')
      await proof('call', {
        method: 'terminate',
        args: [task('current-A')],
        label: 'old-stop',
        from: 'old-A',
      })
      await done('old-stop')
      assert.equal((await snapshot()).operations['old-stop'].value, false)
      assert.equal((await snapshot()).requests.length, beforeStale)

      const failedStop = await next(() =>
        proof('call', { method: 'terminate', args: [task('current-B', 'B')], label: 'failed-stop' })
      )
      await complete(failedStop.index, { failure: 'task denied' })
      await done('failed-stop')
      assert.equal((await snapshot()).operations['failed-stop'].value, false)
      const rejectedStop = await next(() =>
        proof('call', {
          method: 'terminate',
          args: [task('current-B', 'B')],
          label: 'rejected-stop',
        })
      )
      await complete(rejectedStop.index, { reject: 'task transport failed' })
      await done('rejected-stop')
      assert.equal((await snapshot()).operations['rejected-stop'].value, false)

      const closedRead = await next(() =>
        proof('call', { method: 'refresh', label: 'closed-read' })
      )
      const closedStop = await next(() =>
        proof('call', { method: 'terminate', args: [task('current-B', 'B')], label: 'closed-stop' })
      )
      await proof('unmount')
      const closedCount = (await snapshot()).requests.length
      const noticeCount = (await snapshot()).notices.length
      await complete(closedStop.index, { data: terminated })
      await complete(closedRead.index, { reject: 'closed read failed' })
      await done('closed-stop')
      assert.equal((await snapshot()).operations['closed-stop'].value, true)
      assert.equal((await snapshot()).requests.length, closedCount)
      assert.equal((await snapshot()).notices.length, noticeCount)
      assert.equal((await snapshot()).subscriptions, 0)

      const pageRead = await next(() => proof('mount', { mode: 'page' }))
      await complete(pageRead.index, { failure: 'initial task failure' })
      assert.equal(await page.getByRole('alert').textContent(), 'initial task failure')
      assert.equal(await page.getByText('tasksPage.backgroundEmpty', { exact: true }).count(), 0)
      const rejectedRead = await next(() =>
        page.getByRole('button', { name: 'common.refresh', exact: true }).click()
      )
      await complete(rejectedRead.index, { reject: 'task transport unavailable' })
      assert.equal(await page.getByRole('alert').textContent(), 'task transport unavailable')
      const retry = await next(() =>
        page.getByRole('button', { name: 'common.refresh', exact: true }).click()
      )
      const visibleTasks = [task('visible-A'), task('visible-B')]
      await complete(retry.index, { data: visibleTasks })
      await page.getByText('command visible-A', { exact: true }).waitFor()
      const openStop = (index) =>
        page.getByRole('button', { name: 'tasksPage.terminate', exact: true }).nth(index).click()
      await openStop(0)
      const dialog = page.getByRole('dialog')
      const confirmStop = () =>
        dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).click()
      const uiStop = await next(confirmStop)
      await complete(uiStop.index, { reject: 'visible stop rejected' })
      assert.equal(
        await dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).isEnabled(),
        true
      )
      assert.equal(await dialog.count(), 1, 'failure keeps confirmation available')

      const pendingA = await next(confirmStop)
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await openStop(1)
      const pendingB = await next(confirmStop)
      assert.equal(pendingB.input.id, 'visible-B')
      const afterA = await next(() => complete(pendingA.index, { data: terminated }))
      await complete(afterA.index, { data: visibleTasks })
      assert.equal(await dialog.count(), 1, 'A success must not close the newer B confirmation')
      assert.equal(
        await dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).isDisabled(),
        true,
        'A completion must not end B pending'
      )
      await complete(pendingB.index, { failure: 'B stop failed' })
      assert.equal(
        await dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).isEnabled(),
        true
      )
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })

      await openStop(0)
      const firstOpeningA = await next(confirmStop)
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await openStop(0)
      const reopenedA = await next(confirmStop)
      await complete(firstOpeningA.index, { reject: 'earlier A opening failed' })
      assert.equal(
        await dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).isDisabled(),
        true,
        'the same task reopened is a distinct confirmation owner'
      )
      await complete(reopenedA.index, { failure: 'new A opening failed' })
      assert.equal(
        await dialog.getByRole('button', { name: 'tasksPage.terminate', exact: true }).isEnabled(),
        true
      )
      const finalStop = await next(confirmStop)
      const finalRefresh = await next(() => complete(finalStop.index, { data: terminated }))
      await complete(finalRefresh.index, { failure: 'task reload after successful stop failed' })
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        await page.getByRole('alert').textContent(),
        'task reload after successful stop failed'
      )
      assert.equal(await page.getByText('command visible-B', { exact: true }).count(), 1)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'an uncommitted task scope cannot revoke the current read, including StrictMode replay',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.taskProof)
      const { proof, snapshot, complete, state } = harness(page)
      await proof('mount', { strict: true })
      const initial = (await snapshot()).requests
      assert.equal(initial.length, 2)
      assert.equal((await snapshot()).subscriptions, 1)
      await proof('transition', { ids: ['B'], suspend: true })
      await page.waitForFunction(() => window.taskProof.snapshot().suspendedRenders.length > 0)
      await complete(0, { reject: 'obsolete StrictMode read' })
      await state({ loading: true, error: null })
      await complete(1, { data: [task('committed-A')] })
      await state({ ids: ['committed-A'], loading: false, error: null })
      await proof('recover')
      assert.equal(
        (await snapshot()).requests.length,
        2,
        'discarded B must not install a read or disturb the committed A owner'
      )
      assert.deepEqual((await snapshot()).notices, [])
      await proof('unmount')
      assert.equal((await snapshot()).subscriptions, 0)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
