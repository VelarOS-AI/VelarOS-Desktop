// 用途：真实 React 保留已确认的删除事实，过期/失败的列表读取不伪造空结果。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/memory/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { settings: {
    listMemoryScopes: () => window.memoryProof.request('scopes', {}),
    listMemoryEntries: scope => window.memoryProof.request('entries', {scope}),
    removeMemoryEntry: (scope, id) => window.memoryProof.request('remove', {scope, id}),
  } };`,
  '@/hooks/app/provider/AppConfigProvider':
    'export function useAppConfig() { return window.memoryProof.config }',
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.memoryProof.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
}
const updatedAt = '2026-11-09T00:00:00.000Z'
const summary = (count = 2) => [{ scope: 'system', count, updatedAt }]
const entry = (id) => ({
  id,
  revision: `revision-${id}`,
  type: 'user',
  title: `Memory ${id}`,
  description: `Description ${id}`,
  tags: [],
  content: `Actual memory content ${id}`,
  updatedAt,
})

function harness(page) {
  const proof = (method, value) =>
    page.evaluate(({ method, value }) => window.memoryProof[method](value), { method, value })
  const snapshot = () => proof('snapshot')
  const complete = async (index, value) => {
    await page.evaluate(({ index, value }) => window.memoryProof.complete(index, value), {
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
      (index) => window.memoryProof.snapshot().requests.length > index,
      index
    )
    return { ...(await snapshot()).requests[index], index }
  }
  const state = (expected) =>
    page.waitForFunction((expected) => {
      const current = window.memoryProof.snapshot().state
      return Object.entries(expected).every(
        ([key, value]) => JSON.stringify(current?.[key]) === JSON.stringify(value)
      )
    }, expected)
  const done = (label) =>
    page.waitForFunction(
      (label) => window.memoryProof.snapshot().operations[label]?.status === 'fulfilled',
      label
    )
  const read = async (scopeRequest, entries) => {
    const entriesRequest = await next(() =>
      complete(scopeRequest.index, { data: summary(entries.length) })
    )
    assert.equal(entriesRequest.method, 'entries')
    assert.deepEqual(entriesRequest.input, { scope: 'system' })
    await complete(entriesRequest.index, { data: entries })
  }
  return { proof, snapshot, complete, next, state, done, read }
}

test(
  'memory refresh identity preserves successful deletion, including failed refresh and unmount receipts',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.memoryProof)
      const { proof, snapshot, complete, next, state, done, read } = harness(page)
      const initial = await next(() => proof('mount'))
      await read(initial, [entry('A'), entry('B')])
      await state({ loading: false })
      const entryFailure = await next(() =>
        proof('call', { method: 'refresh', label: 'entry-failure' })
      )
      const failedEntries = await next(() => complete(entryFailure.index, { data: summary() }))
      await complete(failedEntries.index, { failure: 'memory entries unavailable' })
      await state({
        loading: false,
        error: 'memory entries unavailable',
        scopes: [{ scope: 'system', count: 2, updatedAt, ids: ['A', 'B'] }],
      })
      const oldRead = await next(() => proof('call', { method: 'refresh', label: 'old-read' }))
      const oldEntries = await next(() => complete(oldRead.index, { data: summary() }))
      const removeA = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('A')], label: 'remove-A' })
      )
      assert.deepEqual(removeA.input, { scope: 'system', id: 'A' })
      const afterDelete = await next(() => complete(removeA.index, { data: { removed: true } }))
      await state({ scopes: [{ scope: 'system', count: 1, updatedAt, ids: ['B'] }], loading: true })
      await complete(oldEntries.index, { data: [entry('A'), entry('B')] })
      assert.deepEqual(
        (await snapshot()).state.scopes[0].ids,
        ['B'],
        'old read cannot resurrect a confirmed deletion'
      )
      await state({ loading: true })
      await complete(afterDelete.index, { failure: 'refresh after deletion failed' })
      await done('remove-A')
      assert.equal((await snapshot()).operations['remove-A'].value, true)
      await state({ loading: false, error: 'refresh after deletion failed' })
      assert.equal(
        (await snapshot()).notices.some((notice) => notice.title === 'settings.memoryRemoveFailed'),
        false
      )

      const first = await next(() => proof('call', { method: 'refresh', label: 'first' }))
      const firstEntries = await next(() => complete(first.index, { data: summary() }))
      const second = await next(() => proof('call', { method: 'refresh', label: 'second' }))
      const secondEntries = await next(() => complete(second.index, { data: summary(3) }))
      await complete(firstEntries.index, { reject: 'obsolete entries failure' })
      await state({ loading: true, error: null })
      await complete(secondEntries.index, { data: [entry('B'), entry('C'), entry('D')] })
      await state({
        loading: false,
        scopes: [{ scope: 'system', count: 3, updatedAt, ids: ['B', 'C', 'D'] }],
      })

      const failed = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('B')], label: 'failed-delete' })
      )
      await complete(failed.index, { failure: 'memory removal denied' })
      await done('failed-delete')
      assert.equal((await snapshot()).operations['failed-delete'].value, false)
      assert.deepEqual((await snapshot()).state.scopes[0].ids, ['B', 'C', 'D'])
      const rejected = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('C')], label: 'rejected-delete' })
      )
      await complete(rejected.index, { reject: 'memory removal transport failed' })
      await done('rejected-delete')
      assert.equal((await snapshot()).operations['rejected-delete'].value, false)

      const absent = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('B')], label: 'already-absent' })
      )
      const afterAbsent = await next(() => complete(absent.index, { data: { removed: false } }))
      await state({ scopes: [{ scope: 'system', count: 2, updatedAt, ids: ['C', 'D'] }] })
      await read(afterAbsent, [entry('C'), entry('D')])
      await done('already-absent')
      assert.equal((await snapshot()).operations['already-absent'].value, true)

      const removeC = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('C')], label: 'remove-C' })
      )
      const removeD = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('D')], label: 'remove-D' })
      )
      const afterC = await next(() => complete(removeC.index, { data: { removed: true } }))
      const afterD = await next(() => complete(removeD.index, { data: { removed: true } }))
      await state({ scopes: [], loading: true })
      const beforeOldScope = (await snapshot()).requests.length
      await complete(afterC.index, { data: summary() })
      assert.equal(
        (await snapshot()).requests.length,
        beforeOldScope,
        'obsolete summaries must not start a second-stage read'
      )
      await complete(afterD.index, { data: [] })
      await done('remove-C')
      await done('remove-D')
      await state({ scopes: [], loading: false, error: null })
      assert.equal((await snapshot()).operations['remove-C'].value, true)
      assert.equal((await snapshot()).operations['remove-D'].value, true)

      const closedRead = await next(() =>
        proof('call', { method: 'refresh', label: 'closed-read' })
      )
      const closedDelete = await next(() =>
        proof('call', { method: 'remove', args: ['system', entry('E')], label: 'closed-delete' })
      )
      await proof('unmount')
      const closedCount = (await snapshot()).requests.length
      const noticeCount = (await snapshot()).notices.length
      await complete(closedRead.index, { data: summary() })
      await complete(closedDelete.index, { data: { removed: true } })
      await done('closed-delete')
      assert.equal((await snapshot()).operations['closed-delete'].value, true)
      assert.equal((await snapshot()).requests.length, closedCount)
      assert.equal((await snapshot()).notices.length, noticeCount)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'memory errors stay visible through StrictMode replay and successful deletion closes its dialog even when reload fails',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.memoryProof)
      const { proof, snapshot, complete, next, read } = harness(page)
      await proof('mount', { mode: 'section', strict: true })
      assert.equal((await snapshot()).requests.length, 2)
      await complete(0, { data: summary() })
      assert.equal((await snapshot()).requests.length, 2, 'replayed owner cannot fan out entries')
      await complete(1, { failure: 'memory initial read failed' })
      assert.equal(await page.getByRole('alert').textContent(), 'memory initial read failed')
      assert.equal(await page.getByText('settings.memoryEntriesEmpty', { exact: true }).count(), 0)
      const refresh = () =>
        page.getByRole('button', { name: 'common.refresh', exact: true }).click()
      const rejected = await next(refresh)
      await complete(rejected.index, { reject: 'memory transport unavailable' })
      assert.equal(await page.getByRole('alert').textContent(), 'memory transport unavailable')
      const retry = await next(refresh)
      await read(retry, [entry('A'), entry('B')])
      await page.getByRole('button', { name: 'settings.memoryExpandScope', exact: true }).click()
      await page.getByText('Memory A', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'settings.memoryRemove', exact: true }).first().click()
      const dialog = page.getByRole('dialog')
      const confirm = () =>
        dialog.getByRole('button', { name: 'settings.memoryRemove', exact: true }).click()
      const failedDelete = await next(confirm)
      await complete(failedDelete.index, { failure: 'memory delete denied' })
      assert.equal(await dialog.count(), 1)
      assert.equal(
        await dialog
          .getByRole('button', { name: 'settings.memoryRemove', exact: true })
          .isEnabled(),
        true
      )
      const removed = await next(confirm)
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'settings.memoryRemove', exact: true }).nth(1).click()
      const pendingB = await next(confirm)
      assert.equal(pendingB.input.id, 'B')
      const afterDelete = await next(() => complete(removed.index, { data: { removed: true } }))
      await complete(afterDelete.index, { reject: 'reload of remaining memories failed' })
      assert.equal(await dialog.count(), 1, 'A deletion must not close the newer B confirmation')
      assert.equal(
        await dialog
          .getByRole('button', { name: 'settings.memoryRemove', exact: true })
          .isDisabled(),
        true,
        'A deletion and refresh completion must not end B pending'
      )
      await complete(pendingB.index, { failure: 'B deletion denied' })
      assert.equal(
        await dialog
          .getByRole('button', { name: 'settings.memoryRemove', exact: true })
          .isEnabled(),
        true
      )
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        await page.getByRole('alert').textContent(),
        'reload of remaining memories failed'
      )
      assert.equal(await page.getByText('Memory A', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Memory B', { exact: true }).count(), 1)
      await page.getByRole('button', { name: 'settings.memoryRemove', exact: true }).click()
      const firstOpeningB = await next(confirm)
      await dialog.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'settings.memoryRemove', exact: true }).click()
      const reopenedB = await next(confirm)
      await complete(firstOpeningB.index, { reject: 'earlier B opening failed' })
      assert.equal(
        await dialog
          .getByRole('button', { name: 'settings.memoryRemove', exact: true })
          .isDisabled(),
        true,
        'the same entry reopened is a distinct confirmation owner'
      )
      await complete(reopenedB.index, { failure: 'new B opening failed' })
      assert.equal(
        await dialog
          .getByRole('button', { name: 'settings.memoryRemove', exact: true })
          .isEnabled(),
        true
      )
      assert.equal(
        (await snapshot()).notices.filter(
          (notice) => notice.title === 'settings.memoryRemoveFailed'
        ).length,
        4
      )
      const finalDelete = await next(confirm)
      const finalRefresh = await next(() =>
        complete(finalDelete.index, { data: { removed: true } })
      )
      await complete(finalRefresh.index, { failure: 'reload after final deletion failed' })
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        await page.getByRole('alert').textContent(),
        'reload after final deletion failed'
      )
      assert.equal(await page.getByText('Memory B', { exact: true }).count(), 0)
      assert.equal(await page.getByText('settings.memoryEntriesEmpty', { exact: true }).count(), 0)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
