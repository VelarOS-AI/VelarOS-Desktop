// 用途：一条真实人员创建主链验证模板选择、重复准入保护与只读详情。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/people/browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'people-browser-account' } } } } }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      getPeopleCatalog: () => window.peopleProof.ipc.people.getPeopleCatalog(),
      createPerson: request => window.peopleProof.ipc.people.createPerson(request),
      savePersonTemplate: request => window.peopleProof.ipc.people.savePersonTemplate(request),
      onPeopleChanged: listener => window.peopleProof.ipc.people.onPeopleChanged(listener),
    },
    settings: { listFeatures: () => window.peopleProof.settings.listFeatures(), onFeaturesChanged: listener => window.peopleProof.settings.onFeaturesChanged(listener) },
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
  'People creates an identity from catalog metadata and presents a selected read-only profile',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(url)
        await page.getByRole('button', { name: 'people.create', exact: true }).click()
        const creation = page.getByRole('dialog', { name: 'people.createTitle' })
        await creation.getByRole('combobox', { name: 'people.template' }).click()
        await page.getByRole('option', { name: 'Engineer', exact: true }).click()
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
        const template = pending.templates.find((entry) => entry.name === 'Engineer')
        assert.deepEqual(pending.requests[0].input, { name: 'Lin', templateId: template.id })
        assert.deepEqual(Object.keys(pending.requests[0].input).sort(), ['name', 'templateId'])
        assert.equal(
          await creation.getByRole('button', { name: 'people.creating' }).isDisabled(),
          true
        )

        await page.evaluate(() => window.peopleProof.completeCreation(0))
        await creation.waitFor({ state: 'hidden' })
        await page.getByRole('heading', { name: 'Lin', exact: true }).waitFor()
        const workButton = await page
          .getByRole('button', { name: 'people.startWork', exact: true })
          .boundingBox()
        assert(workButton && workButton.x >= 0 && workButton.x + workButton.width <= 1280)
        await page
          .getByText('Implement the requested software with focused validation.', { exact: true })
          .waitFor()
        assert.equal(await page.locator('input, textarea, [contenteditable="true"]').count(), 0)
        assert.equal(await page.getByRole('button', { name: /edit|rename|modify/iu }).count(), 0)

        const result = await page.evaluate(() => window.peopleProof.snapshot())
        assert.equal(result.requests.length, 1)
        assert.equal(result.people.length, 1)
        assert.equal(result.people[0].templateId, template.id)
        assert.deepEqual(result.unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)

test(
  'People only lists registered work and rejects an unregistered member selection',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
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
      }
    )
  }
)

test(
  'an empty catalog creates a template before offering person creation',
  { timeout: 30000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.goto(`${url}?empty-templates`)
        assert.equal(
          await page.getByRole('button', { name: 'people.create', exact: true }).count(),
          0
        )
        await page.getByRole('button', { name: 'people.createTemplate', exact: true }).click()
        const editor = page.getByRole('dialog', { name: 'people.createTemplate', exact: true })
        await editor
          .getByRole('textbox', { name: 'people.templateName', exact: true })
          .fill('Notes profile')
        await editor
          .getByRole('textbox', { name: 'people.templateDescription', exact: true })
          .fill('Organize supplied notes.')
        await editor
          .getByRole('textbox', { name: 'people.instructions', exact: true })
          .fill('Produce a concise record from the supplied material.')
        await editor.getByRole('button', { name: 'people.saveTemplate', exact: true }).click()
        await editor.waitFor({ state: 'hidden' })
        await page.getByRole('tab', { name: 'people.tabs.templates', exact: true }).click()
        await page.getByRole('heading', { name: 'Notes profile', exact: true }).waitFor()
        await page.getByRole('tab', { name: 'people.tabs.people', exact: true }).click()
        await page.getByRole('button', { name: 'people.create', exact: true }).click()
        const person = page.getByRole('dialog', { name: 'people.createTitle', exact: true })
        assert(
          await person
            .getByRole('combobox', { name: 'people.template', exact: true })
            .getByText('Notes profile', { exact: true })
            .isVisible()
        )
        const proof = await page.evaluate(() => window.peopleProof.snapshot())
        assert.equal(proof.templates.length, 1)
        assert.equal(proof.templateRequests.length, 1)
        assert.deepEqual(proof.templateRequests[0].configuration.tools, [])
        assert.deepEqual(proof.templateRequests[0].configuration.capabilities, [])
        assert.deepEqual(proof.unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
