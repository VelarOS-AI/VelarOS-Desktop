// 用途：验证岗位卡片、分类、搜索、档案返回及后台刷新。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import templates from '../../../../../fixtures/personTemplates.json' with { type: 'json' }
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixture = {
  fixturePath: '/tests/src/renderer/features/people/browser/index.html',
  plugins: [tailwindcss()],
  boundaryModules: {
    '@test/peopleCatalog': `export const ServerPersonTemplates = ${JSON.stringify(templates)}`,
    '@/contexts/GlobalMessageContext':
      'export function useGlobalMessage() { return { error: () => {} } }',
    '@/hooks/app/provider/AppConfigProvider':
      'export function useAppConfig() { return { memory: { config: { userProvider: "local", provider: "local", mem0: { apiKey: "" } }, isReady: true, isLoading: false, isSaving: false, issue: null } } }',
    '@/ipc': `import { createFeatureCatalog } from '/tests/src/renderer/fixtures/featureCatalog.js'
const call = (method, request) => window.peopleProof.invoke(method, request);
      export const rendererIpcAvailable = true
      export const resolveDroppedFilePath = () => ''
      const catalog = createFeatureCatalog(['people','memory'])
      window.peopleCatalog = catalog
      export const rendererIpc = {settings: catalog, people: {
        listPeople: () => call("listPeople"),
        listPersonTemplates: () => call("listPersonTemplates"),
        listImportedPersonTemplates: () => call("listImportedPersonTemplates"),
        importPersonTemplate: request => call("importPersonTemplate", request),
        onPeopleChanged: () => () => {},
      }, system: { pickDirectory: () => call("pickDirectory") } };`,
  },
}

test('停用后成员搜索和卡片同步隐藏默认能力，重新启用后恢复', { timeout: 45000 }, async () => {
  await withRendererBrowser(fixture, async ({ page, url, errors }) => {
    await page.goto(`${url}?members&sample`)
    const search = page.getByLabel('搜索成员', { exact: true })
    await search.waitFor()
    const toggle = (enabled) =>
      page.evaluate((enabled) => {
        window.peopleCatalog.publish(
          [
            { id: 'people', installed: true, enabled: true },
            {
              id: 'sample-review',
              name: '样例审阅',
              description: '检查样例',
              installed: true,
              enabled,
            },
          ],
          { kind: 'activation', id: 'sample-review', enabled }
        )
      }, enabled)
    await toggle(true)
    const count = page.getByText('1 项默认能力', { exact: true })
    await count.waitFor()
    await search.fill('样例审阅')
    const member = page.getByRole('button', { name: '查看示例成员' })
    await member.waitFor()
    await toggle(false)
    await member.waitFor({ state: 'detached' })
    await search.clear()
    await page.getByText('按任务选择能力', { exact: true }).waitFor()
    assert.equal(await count.count(), 0)
    await toggle(true)
    await count.waitFor()
    assert.deepEqual(errors, [])
  })
})

test('我的成员使用简洁加载提示，人才库首次读取时显示骨架', { timeout: 45000 }, async () => {
  await withRendererBrowser(fixture, async ({ page, url, errors }) => {
    await page.setViewportSize({ width: 1100, height: 750 })
    await page.goto(`${url}?members&hold=listPeople&hold=listPersonTemplates`)
    const loading = page.getByRole('status', { name: '正在加载', exact: true })
    const cards = loading.locator('[data-slot="skeleton"]')
    const noMembers = page.getByRole('heading', { name: '还没有成员', exact: true })

    await loading.waitFor()
    assert.equal(await cards.count(), 0)
    assert.equal(await noMembers.count(), 0)
    await page.evaluate(() => window.peopleProof.releaseRead())
    await noMembers.waitFor()
    assert.equal(await loading.count(), 0)

    await page.getByRole('tab', { name: '人才库', exact: true }).click()
    await page.waitForFunction(() => window.peopleProof.snapshot().pending === 1)
    await cards.first().waitFor()
    assert.equal(await page.getByRole('heading', { name: '暂无可用简历', exact: true }).count(), 0)
    assert.equal(
      await cards.first().evaluate((card) => getComputedStyle(card).animationName),
      'velar-skeleton-pulse'
    )
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(
      await cards.first().evaluate((card) => getComputedStyle(card).animationName),
      'none'
    )
    await page.evaluate(() => window.peopleProof.releaseRead())
    await page.getByRole('list', { name: '人才库', exact: true }).waitFor()
    assert.equal(await loading.count(), 0)
    assert.deepEqual(errors, [])
  })
})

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
    await card.getByTitle('远端', { exact: true }).locator('svg').waitFor()
    assert.equal(await card.getByText(sample.description, { exact: true }).count(), 1)
    assert.equal(await page.getByRole('dialog').count(), 0)

    const capture = async (filename) => {
      const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      if (!directory) return
      await mkdir(directory, { recursive: true })
      await page.screenshot({ path: resolve(directory, filename) })
    }
    await cards
      .locator('img')
      .evaluateAll(async (images) => Promise.all(images.map((img) => img.decode())))
    assert.equal(await card.locator('img').getAttribute('src'), sample.portrait)
    assert.ok((await cards.locator('img[src*="portrait-atlas"]').count()) > 0)
    await capture('人才库.png')
    await search.fill(sample.suggestedName)
    assert.equal(await cards.getByRole('button').count(), 1)
    await card.waitFor()
    await search.clear()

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
    assert(
      snapshot.calls.every((method) =>
        ['listPeople', 'listPersonTemplates', 'listImportedPersonTemplates'].includes(method)
      )
    )
    assert.deepEqual(errors, [])
  })
})

test('创建简历菜单只提供 GitHub 链接和本地文件夹导入', { timeout: 45000 }, async () => {
  await withRendererBrowser(fixture, async ({ page, url, errors }) => {
    await page.setViewportSize({ width: 1100, height: 750 })
    await page.goto(url)
    const create = page.getByRole('button', { name: '创建简历', exact: true })
    const refresh = page.getByRole('button', { name: '刷新', exact: true })
    const createBounds = await create.boundingBox()
    const refreshBounds = await refresh.boundingBox()
    assert(createBounds && refreshBounds && refreshBounds.x > createBounds.x)
    assert.equal(await create.locator('svg').count(), 1)
    const choose = async (choice) => {
      await create.click()
      await page.getByRole('button', { name: choice, exact: true }).click()
    }
    const close = async (name) => {
      const profile = page.getByRole('dialog', { name, exact: true })
      await profile.getByRole('button', { name: '返回人才库', exact: true }).click()
      await profile.waitFor({ state: 'hidden' })
    }
    await create.click()
    const menu = page.getByRole('dialog', { name: '创建简历', exact: true })
    await menu.waitFor()
    assert.deepEqual(await menu.getByRole('button').allTextContents(), [
      'GitHub 链接',
      '本地文件夹',
    ])
    const menuBounds = await menu.boundingBox()
    assert(menuBounds && menuBounds.width < 192, JSON.stringify(menuBounds))
    await menu.getByRole('button', { name: 'GitHub 链接', exact: true }).click()
    const github = page.getByRole('dialog', { name: '从 GitHub 导入简历', exact: true })
    assert.equal(await github.locator('input, textarea').count(), 1)
    const source = github.getByLabel('GitHub 仓库或技能链接')
    await source.fill('https://other.test/user/repo')
    assert.equal(await github.getByRole('button', { name: '确定' }).isDisabled(), true)
    await source.fill('openai/skills')
    await github.getByText('整个仓库', { exact: true }).waitFor()
    await source.fill(
      'https://github.com/openai/skills/blob/main/skills/.curated/imagegen/SKILL.md'
    )
    await github.getByText(/单个技能.*SKILL.md/).waitFor()
    const output = process.env.VELAROS_TEST_SCREENSHOT_DIR
    if (output)
      await page.screenshot({ animations: 'disabled', path: resolve(output, '导入技能.png') })
    await source.fill('https://github.com/mattpocock/skills/tree/main/skills')
    await github.getByText(/目录.*main.*skills/).waitFor()
    await github.getByRole('button', { name: '确定', exact: true }).click()
    const imported = page.getByRole('dialog', { name: 'mattpocock/skills', exact: true })
    await imported.getByRole('heading', { name: '仓库封面', exact: true }).waitFor()
    const image = imported.locator('img').first()
    await image.evaluate((img) => img.decode())
    assert.match(await image.getAttribute('src'), /^data:image\/png/)
    assert.equal(await image.evaluate((img) => getComputedStyle(img).objectViewBox), 'none')
    await imported.getByText(/mattpocock\/skills · abcdef0/).waitFor()
    await imported.getByText('简历技能 · 6 项').waitFor()
    if (output)
      await page.screenshot({ animations: 'disabled', path: resolve(output, '技能档案.png') })
    await imported.getByRole('searchbox', { name: '搜索简历技能' }).fill('复现')
    await imported.getByText('简历技能 · 1 项').waitFor()
    assert.equal(await imported.getByText('debug · 复现错误').count(), 1)
    await close('mattpocock/skills')
    const cardFor = (name) => page.getByRole('button', { name: `查看${name}的简历`, exact: true })
    await cardFor('mattpocock/skills')
      .getByTitle('GitHub', { exact: true })
      .locator('svg')
      .waitFor()

    await page.setViewportSize({ width: 390, height: 844 })
    const ownerAvatar = cardFor('mattpocock/skills').locator('img')
    assert.match(await ownerAvatar.getAttribute('src'), /^data:image\/png/)
    await ownerAvatar.dispatchEvent('error')
    await cardFor('mattpocock/skills').locator('img[src*="portrait-atlas"]').waitFor()
    await choose('本地文件夹')
    await close('local-workflows')
    await cardFor('local-workflows').getByTitle('本地', { exact: true }).locator('svg').waitFor()

    const snapshot = await page.evaluate(() => window.peopleProof.snapshot())
    assert.deepEqual(snapshot.importRequests, [
      { source: 'github', url: 'https://github.com/mattpocock/skills/tree/main/skills' },
      { source: 'local', directory: 'D:/test/local-workflows' },
    ])
    assert.equal(snapshot.calls.filter((method) => method === 'pickDirectory').length, 1)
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
    const sample = templates.at(-1)
    const profile = page.getByRole('dialog', { name: sample.name, exact: true })
    await profile.waitFor()
    await page.evaluate(() => window.peopleProof.releaseRead())
    await profile.getByText(sample.configuration.instructions, { exact: true }).waitFor()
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
