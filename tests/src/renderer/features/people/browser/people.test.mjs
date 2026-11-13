// 用途：验证人才中心的分类、搜索、行选择、内联简历及登录状态独立，浏览不创建人员。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import templates from '../../../../../fixtures/personTemplates.json'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/people/browser/index.html'
const boundaryModules = {
  '@/hooks/app/provider/AppConfigProvider': `export function useAppConfig() { return { memory: { config: { enabled: true, provider: 'local', mem0: { apiKey: '' } }, isReady: true, isLoading: false, isSaving: false, issue: null } } }`,
  '@test/peopleCatalog': `export const ServerPersonTemplates = ${JSON.stringify(templates)}`,
  '@/runtime/account/CloudAccountContext': `import { useSyncExternalStore } from 'react';
  const subscribe = listener => window.peopleProof.subscribe('context', listener);
  export function useCloudAccount() {
    return useSyncExternalStore(subscribe, () => window.peopleProof.account())
  }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      listPeople: () => window.peopleProof.invoke('listPeople'),
      listPersonTemplates: () => window.peopleProof.invoke('listPersonTemplates'),
      createPerson: request => window.peopleProof.invoke('createPerson', request),
      onPeopleChanged: listener => window.peopleProof.subscribe('people', listener),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: listener => window.peopleProof.subscribe('account', listener),
      onCloudAccountSessionInvalidated: listener => window.peopleProof.subscribe('invalidated', listener),
    } },
  }`,
}

test(
  '人才库的分类、搜索与内联简历支持鼠标、键盘和窄屏，浏览不创建人员',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      { fixturePath, boundaryModules, plugins: [tailwindcss()] },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1440, height: 1024 })
        await page.goto(url)
        await page.waitForFunction(() => window.peopleProof?.snapshot().calls.length > 0)
        const initial = await page.evaluate(() => window.peopleProof.snapshot())
        const sample = initial.templates[0]
        const copy = await page.evaluate((name) => {
          const message = window.peopleProof.message
          return {
            categories: message('people.categories'),
            search: message('people.searchProfiles'),
            all: message('people.allProfiles'),
            profiles: message('people.profiles'),
            noMatches: message('people.noMatchingProfiles'),
            profile: message('people.viewProfileOf', { name }),
            recruit: message('people.recruit'),
          }
        }, sample.name)
        const categories = page.getByRole('navigation', { name: copy.categories, exact: true })
        const roster = page.getByRole('navigation', { name: copy.profiles, exact: true })
        const search = page.getByRole('textbox', { name: copy.search, exact: true })
        const profile = page.getByRole('region', { name: sample.name, exact: true })
        await roster.getByRole('button', { name: copy.profile, exact: true }).waitFor()
        assert.equal(await roster.getByRole('button').count(), initial.templates.length)
        for (const template of initial.templates) {
          await roster
            .getByRole('button', { name: `查看${template.name}的简历`, exact: true })
            .waitFor()
        }
        await profile.waitFor()
        const screenshotDirectory = process.env.VELAROS_TEST_SCREENSHOT_DIR
        const capture = async (filename) => {
          if (!screenshotDirectory) return
          await mkdir(screenshotDirectory, { recursive: true })
          await page.screenshot({ path: resolve(screenshotDirectory, filename) })
        }
        await capture('人才库.png')

        const category = sample.categoryPath[0]
        await categories.getByRole('button').filter({ hasText: category }).click()
        assert.equal(
          await roster.getByRole('button').count(),
          initial.templates.filter((template) => template.categoryPath[0] === category).length
        )
        await categories.getByRole('button').filter({ hasText: copy.all }).click()
        await search.fill(sample.name)
        assert.equal(await roster.getByRole('button').count(), 1)
        await search.fill('不存在的简历检索词')
        await page.getByText(copy.noMatches, { exact: true }).waitFor()
        assert.equal(await roster.count(), 0)
        await search.fill('')
        await roster.getByRole('button', { name: copy.profile, exact: true }).click()
        await profile.getByText(sample.description, { exact: true }).waitFor()
        assert.equal(await profile.locator('[data-slot="tag"]').count(), 0)
        assert.equal(
          await profile.locator('input, textarea, select, [contenteditable="true"]').count(),
          0
        )
        await profile.getByRole('heading', { name: '工作方式', exact: true }).waitFor()
        assert((await profile.locator('li').count()) > 0)
        assert.equal(await profile.getByText(/<!--|tools:|version:/u).count(), 0)
        assert.equal(
          await page.getByRole('button', { name: copy.recruit, exact: true }).isEnabled(),
          true
        )
        await capture('简历详情.png')

        const last = initial.templates.at(-1)
        const lastRow = roster.getByRole('button', { name: `查看${last.name}的简历`, exact: true })
        await lastRow.focus()
        await page.keyboard.press('Enter')
        await page.getByRole('region', { name: last.name, exact: true }).waitFor()
        assert.equal(await lastRow.getAttribute('aria-pressed'), 'true')
        await roster.getByRole('button', { name: copy.profile, exact: true }).click()
        await page.setViewportSize({ width: 390, height: 844 })
        const bounds = await search.boundingBox()
        assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        const detailBounds = await profile.boundingBox()
        assert(detailBounds && detailBounds.x >= 0 && detailBounds.x + detailBounds.width <= 391)
        await capture('人才库-窄屏.png')

        const result = await page.evaluate(() => window.peopleProof.snapshot())
        assert.deepEqual(result.people, [])
        assert(
          result.calls.every((call) => ['listPeople', 'listPersonTemplates'].includes(call.method))
        )
        assert.deepEqual(result.unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)

test('领域刷新保留列表滚动与选中详情，账号切换丢弃旧回执', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      const releaseRead = () =>
        page.evaluate(async () => {
          window.peopleProof.releaseRead()
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
        })
      await page.setViewportSize({ width: 1000, height: 620 })
      await page.goto(url)
      const roster = page.getByRole('navigation', { name: '人才库', exact: true })
      await roster.getByRole('button').first().waitFor()
      const element = await roster.elementHandle()
      assert(element)
      const bottom = await roster.evaluate((node) => {
        node.scrollTop = node.scrollHeight
        return node.scrollTop
      })
      assert(bottom > 200)
      const initialReads = await page.evaluate(() => window.peopleProof.snapshot().calls.length)
      for (let index = 0; index < 3; index++) {
        await page.evaluate(() => window.peopleProof.updateAccount())
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
        assert.equal(
          await page.evaluate(() => window.peopleProof.snapshot().calls.length),
          initialReads
        )
        assert.equal(await element.evaluate((node) => node.isConnected), true)
        assert.equal(await roster.evaluate((node) => node.scrollTop), bottom)
      }
      await page.evaluate(() => {
        window.peopleProof.holdNextRead()
        window.peopleProof.refreshTemplates()
      })
      await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
      assert.equal(await element.evaluate((node) => node.isConnected), true)
      await releaseRead()
      assert.equal(await roster.evaluate((node) => node.scrollTop), bottom)
      await roster.getByRole('button').last().click()
      const selectedName = await page.evaluate(
        () => window.peopleProof.snapshot().templates.at(-1).name
      )
      const profile = page.getByRole('region', { name: selectedName, exact: true })
      await profile.waitFor()
      await page.evaluate(() => {
        window.peopleProof.holdNextRead()
        window.peopleProof.refreshTemplates()
        window.peopleProof.updateAccount()
      })
      await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
      assert.equal(await profile.isVisible(), true)
      const readsBeforeAccountChange = await page.evaluate(
        () => window.peopleProof.snapshot().calls.length
      )
      await page.evaluate(() => window.peopleProof.updateAccount('other-account'))
      await profile.waitFor()
      assert.equal(await element.evaluate((node) => node.isConnected), true)
      assert.equal(
        await page.evaluate(() => window.peopleProof.snapshot().calls.length),
        readsBeforeAccountChange
      )
      await releaseRead()
      await profile.waitFor()
      await page.evaluate(() => {
        window.peopleProof.holdNextRead()
        window.peopleProof.refreshTemplates()
      })
      await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
      const readsBeforeSignOut = await page.evaluate(
        () => window.peopleProof.snapshot().calls.length
      )
      await page.evaluate(() => window.peopleProof.invalidateAccount())
      await roster.waitFor()
      await releaseRead()
      await profile.waitFor()
      assert.equal(
        await page.evaluate(() => window.peopleProof.snapshot().calls.length),
        readsBeforeSignOut
      )
      assert.deepEqual(errors, [])
    }
  )
})
