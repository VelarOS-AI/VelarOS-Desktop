// 用途：验证岗位卡片、分类、搜索、档案返回及后台刷新。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import templates from '../../../../../fixtures/personTemplates.json'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixture = {
  fixturePath: '/tests/src/renderer/features/people/browser/index.html',
  plugins: [tailwindcss()],
  boundaryModules: {
    '@test/peopleCatalog': `export const ServerPersonTemplates = ${JSON.stringify(templates)}`,
    '@/contexts/GlobalMessageContext':
      'export function useGlobalMessage() { return { error: () => {} } }',
    '@/hooks/app/provider/AppConfigProvider':
      'export function useAppConfig() { return { memory: { config: { enabled: true, provider: "local", mem0: { apiKey: "" } }, isReady: true, isLoading: false, isSaving: false, issue: null } } }',
    '@/ipc':
      'export const rendererIpc = { people: { listPeople: () => window.peopleProof.invoke("listPeople"), listPersonTemplates: () => window.peopleProof.invoke("listPersonTemplates"), onPeopleChanged: () => () => {} } }',
  },
}

test('人才库先显示岗位摘要，支持分类、键盘打开档案和窄屏返回', { timeout: 45000 }, async () => {
  await withRendererBrowser(fixture, async ({ page, url, errors }) => {
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.goto(url)
    const sample = templates[0]
    const cards = page.getByRole('list', { name: '人才库', exact: true })
    const search = page.getByRole('searchbox', { name: '搜索人才', exact: true })
    const category = page.getByRole('combobox', { name: '人才分类', exact: true })
    const card = cards.getByRole('button', { name: `查看${sample.name}的简历`, exact: true })
    const profile = page.getByRole('dialog', { name: sample.name, exact: true })
    await card.waitFor()
    assert.equal(await cards.getByRole('button').count(), templates.length)
    assert.equal(await card.getByText(sample.description, { exact: true }).count(), 1)
    assert.equal(await page.getByRole('dialog').count(), 0)

    const capture = async (filename) => {
      const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      if (!directory) return
      await mkdir(directory, { recursive: true })
      await page.screenshot({ path: resolve(directory, filename) })
    }
    await capture('人才库.png')

    await category.click()
    await page.getByRole('option', { name: '产品', exact: true }).click()
    assert.equal(await cards.getByRole('button').count(), 2)
    await search.fill(sample.name)
    await page.getByText('没有符合当前条件的岗位。', { exact: true }).waitFor()
    await page.getByRole('button', { name: '清除筛选', exact: true }).click()
    assert.equal(await search.inputValue(), '')
    assert.equal(await cards.getByRole('button').count(), templates.length)
    await search.fill(sample.name)
    assert.equal(await cards.getByRole('button').count(), 1)

    await card.focus()
    await page.keyboard.press('Enter')
    await profile.getByRole('heading', { name: '工作方式', exact: true }).waitFor()
    assert.equal(await profile.getByText(sample.description, { exact: true }).count(), 1)
    assert.equal(
      await profile.locator('details, input, textarea, select, [contenteditable="true"]').count(),
      0
    )
    const add = profile.getByRole('button', { name: '添加为成员', exact: true })
    const back = profile.getByRole('button', { name: '返回人才库', exact: true })
    const addBounds = await add.boundingBox()
    const backBounds = await back.boundingBox()
    assert(addBounds && backBounds && addBounds.x > backBounds.x && addBounds.y <= backBounds.y)
    await capture('岗位档案.png')
    await page.keyboard.press('Escape')
    await profile.waitFor({ state: 'hidden' })
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-haspopup') === 'dialog'
    )
    assert.equal(await card.evaluate((button) => document.activeElement === button), true)

    await page.setViewportSize({ width: 390, height: 844 })
    await card.click()
    const bounds = await profile.boundingBox()
    assert(bounds && bounds.x === 0 && bounds.width === 390)
    await profile.getByRole('heading', { name: '工作方式', exact: true }).waitFor()
    await capture('岗位档案-窄屏.png')
    await back.click()
    assert.equal(await search.inputValue(), sample.name)
    assert.equal(await cards.getByRole('button').count(), 1)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await capture('人才库-窄屏.png')

    const snapshot = await page.evaluate(() => window.peopleProof.snapshot())
    assert(snapshot.calls.every((method) => ['listPeople', 'listPersonTemplates'].includes(method)))
    assert.deepEqual(errors, [])
  })
})

test('人才库刷新保留列表滚动，打开的档案不随服务回执关闭', { timeout: 45000 }, async () => {
  await withRendererBrowser(fixture, async ({ page, url, errors }) => {
    await page.setViewportSize({ width: 1000, height: 500 })
    await page.goto(url)
    const cards = page.getByRole('list', { name: '人才库', exact: true })
    const lastCard = cards.getByRole('button').last()
    const refresh = page.getByRole('button', { name: '刷新', exact: true })
    await lastCard.waitFor()
    const list = await cards.elementHandle()
    assert(list)
    const originalScroll = await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight
      return element.scrollTop
    })
    assert(originalScroll > 200)

    await page.evaluate(() => window.peopleProof.holdNextRead())
    await refresh.click()
    await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
    await lastCard.click()
    const profile = page.getByRole('dialog', { name: templates.at(-1).name, exact: true })
    await profile.waitFor()
    await page.evaluate(() => window.peopleProof.releaseRead())
    await profile.getByRole('heading', { name: '工作方式', exact: true }).waitFor()
    await profile.getByRole('button', { name: '返回人才库', exact: true }).click()
    await refresh.waitFor()
    assert.equal(await refresh.isEnabled(), true)
    assert.equal(
      await list.evaluate((element) => element.isConnected && element.scrollTop),
      originalScroll
    )
    assert.deepEqual(errors, [])
  })
})
