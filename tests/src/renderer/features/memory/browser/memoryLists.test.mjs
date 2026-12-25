// 用途：验证本机用户与成员时间线、提供方切换及原引用删除。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/memory/browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'memory-browser-account' } } } } }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      listPeople: () => window.memoryProof.request('people', {}),
      onPeopleChanged: listener => window.memoryProof.on('people', listener),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: listener => window.memoryProof.on('account', listener),
      onCloudAccountSessionInvalidated: listener => window.memoryProof.on('invalidated', listener),
    } },
    settings: {
      listMemoryEntries: input => window.memoryProof.request('entries', input),
      removeMemoryEntry: input => window.memoryProof.request('remove', input),
      verifyMemoryApiKey: input => window.memoryProof.request('verify', input),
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
      reference: { id, source, ...(provider === 'local' ? { revision: 'a'.repeat(64) } : {}) },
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

test('member memory discards an old provider read and retains the original deletion target', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.memoryProof)
      const { proof, snapshot, complete, next } = harness(page)
      const initial = await next(() => proof('mount'), 'entries')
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
      const cloud = await next(() => proof('setMemoryConfig', { provider: 'mem0' }), 'entries')
      await complete(cloud.index, { data: read('mem0', 'mem0:alex', 'C') })
      await complete(obsolete.index, { data: read('local', 'local:alex', 'A') })
      await page.getByText('Memory C', { exact: true }).waitFor()
      assert.equal(await page.getByText('Memory A', { exact: true }).count(), 0)

      await page.getByRole('button', { name: 'people.memorySettings.remove', exact: true }).click()
      const dialog = page.getByRole('dialog', {
        name: 'people.memorySettings.removeTitle',
        exact: true,
      })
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
      const beforeSettings = (await snapshot()).requests.length
      const mine = await next(() => proof('mount', 'settings'), 'entries')
      assert.deepEqual(mine.input, { personId: null, page: 1, pageSize: 20 })
      await complete(mine.index, { data: read('local', 'local:user', 'U') })
      const personal = page.getByRole('region', {
        name: 'people.memorySettings.myMemory',
        exact: true,
      })
      await personal.getByText('Memory content U', { exact: true }).waitFor()
      assert.equal(await page.getByRole('dialog').count(), 0)
      assert.equal(
        await personal.getByRole('button', { name: 'people.memorySettings.nextPage' }).count(),
        0
      )
      assert.equal(await page.getByRole('switch').count(), 0)
      const provider = (key, value) =>
        page
          .getByRole('group', { name: 'people.memorySettings.' + key, exact: true })
          .getByRole('button', { name: 'people.memorySettings.' + value, exact: true })
      const memberCloud = provider('provider', 'mem0')
      assert.equal(await memberCloud.locator('svg').count(), 1)
      const providerChange = await next(() => memberCloud.click(), 'config')
      assert.deepEqual(providerChange.input, { provider: 'mem0' })
      assert.equal(await page.getByText('common.saving', { exact: true }).count(), 0)
      await complete(providerChange.index, { data: undefined })
      await page.getByLabel('people.memorySettings.apiKey', { exact: true }).waitFor()
      assert.equal(await memberCloud.getAttribute('aria-pressed'), 'true')
      assert.equal(await provider('userProvider', 'local').getAttribute('aria-pressed'), 'true')
      assert.equal(
        (await snapshot()).requests.length,
        beforeSettings + 2,
        '切换成员提供方不重读我的记忆'
      )
      await page.getByText('Memory U', { exact: true }).waitFor()
      const apiKey = page.getByLabel('people.memorySettings.apiKey', { exact: true })
      const verify = page.getByRole('button', { name: 'people.memorySettings.verifyKey' })
      await proof('mount', 'personalSettings')
      assert.equal(await memberCloud.count(), 0)
      assert.equal(await page.getByText('people.memorySettings.description').count(), 0)
      assert.equal(await apiKey.count(), 0)
      assert.equal(await provider('userProvider', 'local').getAttribute('aria-pressed'), 'true')
      await proof('mount', 'settings')
      assert.equal(await memberCloud.getAttribute('aria-pressed'), 'true')
      assert.equal((await snapshot()).requests.length, beforeSettings + 2)
      const inputBox = await apiKey.boundingBox()
      const buttonBox = await verify.boundingBox()
      assert.ok(inputBox.width > 190, JSON.stringify(inputBox))
      assert.equal(
        await apiKey.evaluate((node) => getComputedStyle(node).backgroundColor),
        'rgb(240, 240, 243)'
      )
      assert.ok(buttonBox.x > inputBox.x + inputBox.width)
      assert.ok(Math.abs(buttonBox.y - inputBox.y) < 8)
      await apiKey.fill(' project-key ')
      const rejectedKey = await next(() => verify.click(), 'verify')
      assert.equal(rejectedKey.input, 'project-key')
      assert.equal(await verify.getAttribute('aria-busy'), 'true')
      await complete(rejectedKey.index, { failure: 'Key rejected' })
      await page.getByText('people.memorySettings.keyVerificationFailed', { exact: true }).waitFor()
      assert.equal((await snapshot()).requests.at(-1).method, 'verify')
      const validKey = await next(() => verify.click(), 'verify')
      const saveKey = await next(() => complete(validKey.index, {}), 'config')
      assert.deepEqual(saveKey.input, { mem0: { apiKey: 'project-key' } })
      await complete(saveKey.index, {})
      await page.getByRole('button', { name: 'people.memorySettings.keyVerified' }).waitFor()
      await apiKey.fill('')
      const clearKey = await next(
        () => page.getByRole('button', { name: 'common.clear', exact: true }).click(),
        'config'
      )
      assert.deepEqual(clearKey.input, { mem0: { apiKey: '' } })
      await complete(clearKey.index, {})
      const remove = personal.getByRole('button', {
        name: 'people.memorySettings.remove',
        exact: true,
      })
      const opacity = () =>
        remove.evaluate(async (button) => {
          await Promise.all(button.getAnimations().map((animation) => animation.finished))
          return getComputedStyle(button).opacity
        })
      await page.mouse.move(0, 0)
      assert.equal(await opacity(), '0')
      await personal.getByRole('listitem').hover()
      assert.equal(await opacity(), '1')
      await remove.click()
      const myDialog = page.getByRole('dialog', {
        name: 'people.memorySettings.removeTitle',
        exact: true,
      })
      const removeMine = await next(
        () =>
          myDialog
            .getByRole('button', { name: 'people.memorySettings.remove', exact: true })
            .click(),
        'remove'
      )
      assert.deepEqual(removeMine.input, {
        personId: null,
        source: 'local:user',
        id: 'U',
        revision: 'a'.repeat(64),
      })
      await complete(removeMine.index, {
        data: {
          provider: 'local',
          source: 'local:user',
          status: 'completed',
          removed: true,
          references: [{ source: 'local:user', id: 'U', revision: 'a'.repeat(64) }],
        },
      })
      await myDialog.waitFor({ state: 'hidden' })
      assert.equal(await page.getByText('Memory U', { exact: true }).count(), 0)
      const change = await next(() => provider('userProvider', 'mem0').click(), 'config')
      assert.deepEqual(change.input, { userProvider: 'mem0' })
      const myCloud = await next(() => complete(change.index, { data: undefined }), 'entries')
      assert.deepEqual(myCloud.input, mine.input)
      await proof('mount', 'personalSettings')
      assert.equal(await memberCloud.count(), 0)
      assert.equal(await apiKey.count(), 1)
      assert.equal(await provider('userProvider', 'mem0').getAttribute('aria-pressed'), 'true')
      const response = read('mem0', 'mem0:user', 'cloud')
      const work = response.records[0]
      const longContent = 'Memory content cloud '.repeat(30).trim()
      await complete(myCloud.index, {
        data: {
          ...response,
          total: 3,
          records: [
            { ...work, content: longContent, tags: ['Project'], updatedAt: '2026-10-01T10:00:00Z' },
            { ...read('mem0', 'mem0:user', 'reference').records[0], type: 'reference' },
            read('mem0', 'mem0:user', 'older').records[0],
          ],
        },
      })
      const group = personal.getByRole('list', { name: 'settings.memoryTypeWork' })
      assert.equal(await personal.getByRole('list').count(), 2)
      assert.equal(await group.getByRole('listitem').count(), 2)
      const preview = group.getByText(longContent, { exact: true })
      assert.ok(await preview.evaluate((span) => span.scrollWidth > span.clientWidth))
      await preview.click()
      const details = page.getByRole('dialog', { name: 'Memory cloud', exact: true })
      await details.getByText(longContent, { exact: true }).waitFor()
      await details.getByText('Project', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      await proof('unmount')
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})

test('timeline orders entries, pages by person, and discards responses after close while account changes leave local memory intact', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.memoryProof)
      const { proof, snapshot, complete, next } = harness(page)
      const initial = await next(() => proof('mount'), 'entries')
      const older = read('local', 'local:alex', 'older').records[0]
      const newer = read('local', 'local:alex', 'newer').records[0]
      await complete(initial.index, {
        data: {
          ...read('local', 'local:alex', 'older'),
          nextPage: 2,
          total: 3,
          records: [
            { ...older, updatedAt: '2026-11-12T10:00:00Z' },
            { ...newer, updatedAt: '2026-11-13T10:00:00Z' },
          ],
        },
      })
      const timeline = page.getByRole('list', { name: 'people.memory.timeline', exact: true })
      assert.deepEqual(await timeline.getByRole('heading').allTextContents(), [
        'Memory newer',
        'Memory older',
      ])
      const latest = timeline.getByRole('listitem').first()
      await latest.getByText('settings.memoryShowContent', { exact: true }).click()
      await latest.getByText('Memory content newer', { exact: true }).waitFor()
      const secondPage = await next(
        () =>
          page.getByRole('button', { name: 'people.memorySettings.nextPage', exact: true }).click(),
        'entries'
      )
      assert.deepEqual(secondPage.input, { personId: PersonId, page: 2, pageSize: 20 })
      await complete(secondPage.index, { data: read('local', 'local:alex', 'undated') })
      await page.getByText('people.memory.unknownDate', { exact: true }).waitFor()
      const pending = await next(
        () => page.getByRole('button', { name: 'common.refresh', exact: true }).click(),
        'entries'
      )
      await proof('unmount')
      await page.getByRole('region', { name: 'people.memory.title' }).waitFor({ state: 'hidden' })
      const other = await next(() => proof('mount', 'other'), 'entries')
      assert.equal(other.input.personId, 'other-person')
      assert.equal(other.input.page, 1)
      await complete(other.index, { data: read('local', 'local:sam', 'Sam') })
      await complete(pending.index, { data: read('local', 'local:alex', 'stale') })
      await page.getByText('Memory Sam', { exact: true }).waitFor()
      assert.equal(await page.getByText('Memory stale', { exact: true }).count(), 0)
      const invalidated = await next(
        () => page.getByRole('button', { name: 'common.refresh', exact: true }).click(),
        'entries'
      )
      await page.evaluate(() => window.memoryProof.emit('invalidated'))
      await complete(invalidated.index, {
        data: read('local', 'local:sam', 'after-invalidation'),
      })
      await page.getByText('Memory after-invalidation', { exact: true }).waitFor()
      assert.equal(await timeline.getByRole('listitem').count(), 1)
      assert.equal(
        (await snapshot()).requests.length,
        invalidated.index + 1,
        '账号退出不清除或重新读取本机记忆'
      )
      await proof('unmount')
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})
