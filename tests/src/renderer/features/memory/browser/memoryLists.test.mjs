// 用途：真实设置入口只验证提供方切换后的旧响应和固定来源删除。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/memory/browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'memory-browser-account' } } } } }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      getPeopleCatalog: () => window.memoryProof.request('people', {}),
      onPeopleChanged: listener => window.memoryProof.on('people', listener),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: listener => window.memoryProof.on('account', listener),
      onCloudAccountSessionInvalidated: listener => window.memoryProof.on('invalidated', listener),
    } },
    settings: {
      listMemoryEntries: input => window.memoryProof.request('entries', input),
      removeMemoryEntry: input => window.memoryProof.request('remove', input),
    },
  };`,
  '@/hooks/app/provider/AppConfigProvider':
    'export function useAppConfig() { return window.memoryProof.useConfig() }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
  '@/i18n/core/errorMessage':
    'export function translateAppErrorMessage(_locale, error) { return error.message }',
}
const PersonId = 'f11d45b8-ae41-4db6-97de-c9b89d89c12a'
const read = (provider, source, id) => ({
  provider,
  source,
  status: 'completed',
  total: 1,
  nextPage: null,
  records: [
    {
      reference: { id, source },
      type: 'work',
      title: `Memory ${id}`,
      description: '',
      tags: [],
      content: `Memory content ${id}`,
      updatedAt: null,
    },
  ],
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
  const next = async (action, method) => {
    const index = (await snapshot()).requests.length
    await action()
    await page.waitForFunction(
      (index) => window.memoryProof.snapshot().requests.length > index,
      index
    )
    const request = (await snapshot()).requests[index]
    assert.equal(request.method, method)
    return { ...request, index }
  }
  return { proof, snapshot, complete, next }
}

test(
  'memory settings discard an old provider read and retain the original deletion target',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.memoryProof)
      const { proof, snapshot, complete, next } = harness(page)
      const people = await next(() => proof('mount'), 'people')
      const initial = await next(
        () =>
          complete(people.index, {
            data: {
              templates: [],
              people: [{ id: PersonId, name: 'Alex' }],
            },
          }),
        'entries'
      )
      assert.deepEqual(initial.input, { personId: PersonId, page: 1, pageSize: 20 })
      await complete(initial.index, { data: read('local', 'local:alex', 'A') })
      await page.getByText('Memory A', { exact: true }).waitFor()
      const beforeAccountSync = (await snapshot()).requests.length
      await page.evaluate(() => {
        window.memoryProof.emit('account', {
          account: { id: 'memory-browser-account', displayName: '更新资料' },
        })
      })
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      assert.equal(
        (await snapshot()).requests.length,
        beforeAccountSync,
        '同一账号的同步不能重读人员或记忆'
      )
      assert.equal(await page.getByText('Memory A', { exact: true }).isVisible(), true)

      const obsolete = await next(
        () => page.getByRole('button', { name: 'common.refresh', exact: true }).click(),
        'entries'
      )
      const providerChange = await next(async () => {
        await page
          .getByRole('combobox', { name: 'people.memorySettings.provider', exact: true })
          .click()
        await page.getByRole('option', { name: 'people.memorySettings.mem0', exact: true }).click()
      }, 'config')
      assert.deepEqual(providerChange.input, { provider: 'mem0' })
      const cloud = await next(() => complete(providerChange.index, { data: undefined }), 'entries')
      await complete(cloud.index, { data: read('mem0', 'mem0:alex', 'C') })
      await complete(obsolete.index, { data: read('local', 'local:alex', 'A') })
      await page.getByText('Memory C', { exact: true }).waitFor()
      assert.equal(await page.getByText('Memory A', { exact: true }).count(), 0)

      await page.getByRole('button', { name: 'people.memorySettings.remove', exact: true }).click()
      const dialog = page.getByRole('dialog')
      const switched = await next(() => proof('setMemoryConfig', { provider: 'local' }), 'entries')
      await complete(switched.index, { data: read('local', 'local:alex', 'A') })
      const deletion = await next(
        () =>
          dialog.getByRole('button', { name: 'people.memorySettings.remove', exact: true }).click(),
        'remove'
      )
      assert.deepEqual(deletion.input, { personId: PersonId, source: 'mem0:alex', id: 'C' })
      const beforeFailure = (await snapshot()).requests.length
      await complete(deletion.index, {
        data: {
          provider: 'local',
          source: 'local:alex',
          status: 'not-saved',
          references: [],
        },
      })
      await dialog.getByText('people.memorySettings.notSaved', { exact: true }).waitFor()
      assert.equal(await dialog.count(), 1)
      assert.equal(
        (await snapshot()).requests.length,
        beforeFailure,
        'a rejected deletion must not trigger a retry or refresh'
      )
      await proof('unmount')
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
