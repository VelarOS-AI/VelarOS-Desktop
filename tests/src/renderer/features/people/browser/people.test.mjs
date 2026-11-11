// 用途：真实人才库的中文消费流程覆盖分类、搜索、简历详情与窄屏；浏览不创建人员或暴露管理表单。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'

import { SystemPersonTemplateCatalog } from '../../../../../../src/main/infrastructure/storage/SystemPersonTemplateCatalog'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const templates = await new SystemPersonTemplateCatalog(
  fileURLToPath(new URL('../../../../../../resources/people', import.meta.url))
).list()
const fixturePath = '/tests/src/renderer/features/people/browser/index.html'
const boundaryModules = {
  '@test/peopleCatalog': `export const SystemPersonTemplates = ${JSON.stringify(templates)}`,
  '@/runtime/account/CloudAccountContext': `import { useSyncExternalStore } from 'react';
  const subscribe = listener => window.peopleProof.subscribe('context', listener);
  export function useCloudAccount() {
    return useSyncExternalStore(subscribe, () => window.peopleProof.account())
  }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      getPeopleCatalog: () => window.peopleProof.invoke('getPeopleCatalog'),
      createPerson: request => window.peopleProof.invoke('createPerson', request),
      onPeopleChanged: listener => window.peopleProof.subscribe('people', listener),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: listener => window.peopleProof.subscribe('account', listener),
      onCloudAccountSessionInvalidated: listener => window.peopleProof.subscribe('invalidated', listener),
    } },
  }`,
}

test('人才库只浏览系统简历，分类、搜索、详情和窄屏均不创建人员', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 1440, height: 960 })
      await page.goto(url)
      await page.waitForFunction(() => window.peopleProof?.snapshot().calls.length > 0)
      const initial = await page.evaluate(() => window.peopleProof.snapshot())
      const templates = initial.templates
      assert(templates.length > 1)
      const sample = templates[0]
      const copy = await page.evaluate((name) => {
        const message = window.peopleProof.message
        return {
          categories: message('people.categories'),
          search: message('people.searchProfiles'),
          all: message('people.allProfiles'),
          noMatches: message('people.noMatchingProfiles'),
          profile: message('people.viewProfileOf', { name }),
          recruit: message('people.recruitToTeam'),
          management: [
            'people.create',
            'people.createTemplate',
            'people.editTemplate',
            'people.saveTemplate',
            'people.copyConfiguration',
          ].map((key) => message(key)),
        }
      }, sample.name)
      const categories = page.getByRole('navigation', { name: copy.categories, exact: true })
      const search = page.getByRole('textbox', { name: copy.search, exact: true })
      await categories.waitFor()
      await page.getByRole('button', { name: copy.profile, exact: true }).waitFor()
      assert.equal(await page.locator('article').count(), templates.length)
      for (const template of templates) {
        const card = page
          .locator('article')
          .filter({ has: page.getByRole('heading', { name: template.name, exact: true }) })
        assert.equal(
          (await card.innerText()).replace(/\s+/gu, ' ').trim(),
          [template.name, template.description, ...template.tags].join(' ')
        )
      }

      const screenshotDirectory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      const capture = async (filename) => {
        if (!screenshotDirectory) return
        await mkdir(screenshotDirectory, { recursive: true })
        await page.screenshot({ path: resolve(screenshotDirectory, filename) })
      }
      await capture('人才库.png')

      const category = sample.categoryPath[0]
      await categories.getByRole('button').filter({ hasText: category }).click()
      const categoryTemplates = templates.filter(
        (template) => template.categoryPath[0] === category
      )
      assert.equal(await page.locator('article').count(), categoryTemplates.length)
      for (const template of categoryTemplates)
        await page.getByRole('heading', { name: template.name, exact: true }).waitFor()
      await categories.getByRole('button').filter({ hasText: copy.all }).click()
      await search.fill(sample.name)
      assert.equal(await page.locator('article').count(), 1)
      await page.getByRole('button', { name: copy.profile, exact: true }).waitFor()

      await search.fill('不存在的简历检索词')
      await page.getByText(copy.noMatches, { exact: true }).waitFor()
      assert.equal(await page.locator('article').count(), 0)
      await search.fill('')
      await page
        .locator('article')
        .first()
        .click({ position: { x: 30, y: 80 } })
      const profile = page.getByRole('dialog', { name: sample.name, exact: true })
      await profile.waitFor()
      await profile.getByText(sample.description, { exact: true }).waitFor()
      for (const tag of sample.tags) await profile.getByText(tag, { exact: true }).waitFor()
      assert.equal(
        await profile.getByRole('button', { name: copy.recruit, exact: true }).isVisible(),
        true
      )
      assert.equal(
        await profile.locator('input, textarea, select, [contenteditable="true"]').count(),
        0
      )
      await profile.getByRole('heading', { name: '工作方式', exact: true }).waitFor()
      assert((await profile.locator('li').count()) > 0)
      assert.equal(await profile.getByText(/<!--|tools:|version:/u).count(), 0)
      for (const name of copy.management)
        assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0)
      await capture('简历详情.png')

      await page.keyboard.press('Escape')
      await profile.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: copy.profile, exact: true }).focus()
      await page.keyboard.press('Enter')
      await profile.waitFor()
      await page.keyboard.press('Escape')
      await profile.waitFor({ state: 'hidden' })
      await page.setViewportSize({ width: 390, height: 844 })
      await search.waitFor()
      const bounds = await search.boundingBox()
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391)
      const layout = await page.evaluate(() => ({
        viewport: window.innerWidth,
        body: document.documentElement.scrollWidth,
        cards: [...document.querySelectorAll('article')].map((card) => {
          const { x, width } = card.getBoundingClientRect()
          return { x, width }
        }),
      }))
      assert(layout.body <= layout.viewport + 1)
      assert(
        layout.cards.every((card) => card.x >= 0 && card.x + card.width <= layout.viewport + 1)
      )
      await capture('人才库-窄屏.png')

      const result = await page.evaluate(() => window.peopleProof.snapshot())
      assert.deepEqual(result.people, [])
      assert(result.calls.every((call) => call.method === 'getPeopleCatalog'))
      assert.deepEqual(result.unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})

test(
  '账号同步不重读人才库，领域刷新保留滚动和详情，换号丢弃旧回执',
  { timeout: 45000 },
  async () => {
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
        await page.setViewportSize({ width: 900, height: 520 })
        await page.goto(url)
        const results = page.getByRole('region', { name: '人才简历', exact: true })
        await results.locator('article').first().waitFor()
        const element = await results.elementHandle()
        assert(element)
        const bottom = await results.evaluate((node) => {
          node.scrollTop = node.scrollHeight
          return node.scrollTop
        })
        assert(bottom > 200, '真实列表必须能够滚动')
        const initialReads = await page.evaluate(() => window.peopleProof.snapshot().calls.length)
        for (let index = 0; index < 3; index++) {
          await page.evaluate(() => window.peopleProof.updateAccount())
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          )
          assert.equal(
            await page.evaluate(() => window.peopleProof.snapshot().calls.length),
            initialReads,
            '账号同步不能重读人才目录'
          )
          assert.equal(await element.evaluate((node) => node.isConnected), true)
          assert.equal(await results.evaluate((node) => node.scrollTop), bottom)
        }
        await page.evaluate(() => {
          window.peopleProof.holdNextRead()
          window.peopleProof.changePeople()
        })
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
        assert.equal(
          await element.evaluate((node) => node.isConnected),
          true,
          '后台同步不能卸载滚动区域'
        )
        assert.equal(await results.evaluate((node) => node.scrollTop), bottom)
        await releaseRead()
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 0)
        assert.equal(await results.evaluate((node) => node.scrollTop), bottom)
        await results.locator('article').last().getByRole('button').click()
        const profile = page.getByRole('dialog')
        await profile.waitFor()
        await page.evaluate(() => {
          window.peopleProof.holdNextRead()
          window.peopleProof.changePeople()
          window.peopleProof.updateAccount()
        })
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
        assert.equal(await profile.isVisible(), true, '账号同步不能关闭正在查看的简历')
        await page.evaluate(() => window.peopleProof.updateAccount('other-account'))
        await page.getByRole('heading', { name: '新账号专属简历', exact: true }).waitFor()
        await profile.waitFor({ state: 'hidden' })
        await releaseRead()
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 0)
        assert.equal(
          await page.getByRole('heading', { name: '新账号专属简历', exact: true }).isVisible(),
          true
        )
        await page.evaluate(() => {
          window.peopleProof.holdNextRead()
          window.peopleProof.changePeople()
        })
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
        await page.evaluate(() => window.peopleProof.invalidateAccount())
        await page.waitForFunction(() => document.querySelectorAll('article').length === 0)
        await releaseRead()
        await page.waitForFunction(() => window.peopleProof.snapshot().pending === 0)
        assert.equal(await page.locator('article').count(), 0)
        assert.deepEqual(errors, [])
      }
    )
  }
)
