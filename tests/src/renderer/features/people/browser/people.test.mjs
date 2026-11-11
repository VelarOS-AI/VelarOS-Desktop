// 用途：真实人才库的中文消费流程覆盖分类、搜索、简历详情与窄屏；浏览不创建人员或暴露管理表单。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/people/browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() {
    return { state: { status: 'ready', snapshot: { account: { id: 'people-browser-account' } } } }
  }`,
  '@/ipc': `export const rendererIpc = {
    people: {
      getPeopleCatalog: () => window.peopleProof.invoke('getPeopleCatalog'),
      createPerson: request => window.peopleProof.invoke('createPerson', request),
      onPeopleChanged: () => window.peopleProof.subscribe(),
    },
    app: { account: {
      onCloudAccountSnapshotChanged: () => window.peopleProof.subscribe(),
      onCloudAccountSessionInvalidated: () => window.peopleProof.subscribe(),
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
      await page.getByRole('button', { name: copy.profile, exact: true }).click()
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
      assert.equal(
        await profile.getByText(sample.configuration.instructions, { exact: true }).count(),
        0
      )
      for (const name of copy.management)
        assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0)
      await capture('简历详情.png')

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
