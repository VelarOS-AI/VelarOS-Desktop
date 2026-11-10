// 用途：一条真实人员创建主链验证模板选择、重复准入保护与只读详情。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/people/browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'people-browser-account' } } } } }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      getPeopleCatalog: () => window.peopleProof.ipc.people.getPeopleCatalog(),
      createPerson: request => window.peopleProof.ipc.people.createPerson(request),
      onPeopleChanged: listener => window.peopleProof.ipc.people.onPeopleChanged(listener),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: listener => window.peopleProof.ipc.app.account.onCloudAccountSnapshotChanged(listener),
      onCloudAccountSessionInvalidated: listener => window.peopleProof.ipc.app.account.onCloudAccountSessionInvalidated(listener),
    } },
  }`,
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
  '@/i18n/core/errorMessage':
    'export function translateAppErrorMessage(_locale, error) { return error?.message ?? "" }',
  // 工作模块仍是真实导入；只切断其错误翻译对整份聊天文案目录的静态依赖。
  '@/i18n/core/i18n.shared': 'export function translateMessage(_locale, key) { return key }',
}

test(
  'People creates one independent identity from an internal template and presents read-only details',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.getByRole('button', { name: 'people.create', exact: true }).click()
      const creation = page.getByRole('dialog', { name: 'people.createTitle' })
      await creation.getByRole('combobox', { name: 'people.template' }).click()
      await page.getByRole('option', { name: 'people.templates.engineering.title' }).click()
      await creation.getByRole('textbox', { name: 'people.name' }).fill('  Lin  ')

      // 同一事件循环点击两次，验证真实 hook 的准入保护，而非只验证 disabled 外观。
      await creation
        .getByRole('button', { name: 'people.create', exact: true })
        .evaluate((button) => {
          button.click()
          button.click()
        })
      await page.waitForFunction(() => window.peopleProof.snapshot().requests.length === 1)
      const pending = await page.evaluate(() => window.peopleProof.snapshot())
      assert.deepEqual(pending.requests[0].input, { name: 'Lin', templateId: 'engineering' })
      assert.deepEqual(Object.keys(pending.requests[0].input).sort(), ['name', 'templateId'])
      assert.equal(
        await creation.getByRole('button', { name: 'people.creating' }).isDisabled(),
        true
      )

      await page.evaluate(() => window.peopleProof.completeCreation(0))
      await creation.waitFor({ state: 'hidden' })
      await page.getByRole('heading', { name: 'Lin', exact: true }).waitFor()
      await page.getByText('people.readOnlyDescription', { exact: true }).waitFor()
      await page
        .getByText('Implement the requested software with focused validation.', { exact: true })
        .waitFor()
      assert.equal(await page.locator('input, textarea, [contenteditable="true"]').count(), 0)
      assert.equal(await page.getByRole('button', { name: /edit|rename|modify/iu }).count(), 0)

      const result = await page.evaluate(() => window.peopleProof.snapshot())
      assert.equal(result.requests.length, 1)
      assert.equal(result.people.length, 1)
      assert.equal(result.people[0].templateId, 'engineering')
      assert.deepEqual(result.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'People only lists registered work and rejects an unregistered member selection',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(`${url}?work-records`)
      await page.getByText('Registered work', { exact: true }).waitFor()
      assert.equal(await page.getByText('Unregistered work', { exact: true }).count(), 0)
      assert.equal(
        await page.getByRole('button', { name: 'people.openWork', exact: true }).count(),
        1
      )
      assert.equal(await page.evaluate(() => window.peopleProof.selectUnregistered()), true)
      await page.getByRole('button', { name: 'people.openWork', exact: true }).click()
      const state = await page.evaluate(() => window.peopleProof.snapshot())
      assert.deepEqual(state.opened, [{ folderId: 'team', sessionId: 'registered' }])
      assert.deepEqual(state.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
