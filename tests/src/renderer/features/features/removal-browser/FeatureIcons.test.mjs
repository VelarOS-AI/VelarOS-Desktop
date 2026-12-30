// 读取实际交付清单，防止新增或改名的官方能力悄悄退回默认拼图。
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFile, readdir, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'

import { officialPluginText } from '../../../../../../src/main/domain/rules/OfficialPluginText.ts'
import { BuiltinDesktopFeatures } from '../../../../../../src/main/domain/rules/BuiltinDesktopFeatures.ts'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'
import { boundaryModules, fixturePath } from './browserFixture.mjs'

async function officialCatalog() {
  const json = async (path) => JSON.parse(await readFile(resolve('resources', path), 'utf8'))
  const bundled = await json('skills/builtin-directories.json')
  const features = await Promise.all(
    bundled.map((name) => json('skills/' + name + '/feature.json'))
  )
  const catalog = features.map((feature) => ({ ...feature, builtin: true, enabled: true }))
  for (const feature of BuiltinDesktopFeatures) {
    if (!catalog.some((item) => item.id === feature.id))
      catalog.push({ ...feature, builtin: true, enabled: false, generation: null })
  }
  for (const dir of (await readdir(resolve('resources/plugins'), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const plugin = officialPluginText(await json('plugins/' + dir.name + '/plugin.json'))
    catalog.push({
      ...plugin,
      id: '@velaros-ai/skill-' + plugin.id,
      distributionId: plugin.id,
      builtin: false,
      installed: false,
      generation: null,
    })
  }
  return catalog
}

test('官方能力分别使用专属图标，安装后保持一致，导出位于开关左侧', { timeout: 60000 }, async () => {
  const catalog = await officialCatalog()
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 910, height: 990 })
      await page.goto(url)
      await page.evaluate(() => window.featureRemovalProof.mount('zh-CN'))
      async function publish(features) {
        await page.waitForFunction(() =>
          window.featureRemovalProof
            .snapshot()
            .requests.some((r) => r.method === 'list' && !r.settled)
        )
        await page.evaluate((features) => {
          const proof = window.featureRemovalProof
          proof.complete(
            proof.snapshot().requests.findIndex((r) => r.method === 'list' && !r.settled),
            { features }
          )
        }, features)
        await page.waitForFunction(
          (count) => document.querySelectorAll('article').length === count,
          features.length
        )
      }
      const icons = () =>
        page
          .locator('article header [data-feature]')
          .evaluateAll((elements) =>
            Object.fromEntries(
              elements.map((el) => [el.dataset.feature, el.querySelector('svg').innerHTML])
            )
          )
      const commands = catalog.map((f) =>
        f.toolDependencies?.length
          ? {
              ...f,
              localTool: {
                available: f.toolDependencies.includes('gh'),
                url: 'https://example.org',
              },
            }
          : f
      )
      await publish(commands)
      const projectCard = page.locator('[data-plugin-id="@velaros-ai/skill-project"]')
      await projectCard.getByText('项目技能', { exact: true }).waitFor()
      const ghCard = page.locator('[data-plugin-id="@velaros-ai/skill-tool-gh"]')
      const gmailCard = page.locator('[data-plugin-id="@velaros-ai/skill-tool-gws"]')
      await ghCard.getByText('已安装', { exact: true }).waitFor()
      await gmailCard.getByText('未安装', { exact: true }).waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /已检测到|未检测到/)
      for (const [kind, name, id] of [
        ['skill', '技能', '@velaros-ai/skill-tool-setup'],
        ['skill', '技能', '@velaros-ai/skill-project'],
        ['skill', '技能', '@velaros-ai/skill-problem-feedback'],
        ['skill', '技能', '@velaros-ai/skill-feature-development'],
        ['tool', '工具', '@velaros-ai/skill-browser'],
        ['extension', '扩展', 'people'],
      ]) {
        const category = page.locator(`[data-feature-kind="${kind}"]`)
        await category.getByRole('heading', { name: new RegExp('^' + name) }).waitFor()
        assert.equal(await category.locator(`[data-plugin-id="${id}"]`).count(), 1)
      }
      const nav = page.getByRole('group', { name: '插件', exact: true })
      await nav.getByRole('button', { name: /^技能/ }).click()
      assert.equal(
        await page.locator('article').count(),
        catalog.filter((f) => f.category === 'skill').length
      )
      await nav.getByRole('button', { name: /^工具/ }).click()
      const status = page.getByRole('combobox', { name: '插件状态' })
      await status.click()
      await page.getByRole('option', { name: '未安装' }).click()
      assert.equal(
        await page.locator('article').count(),
        commands.filter(
          (f) => f.category === 'tool' && (f.localTool?.available ?? f.installed) === false
        ).length
      )
      assert.equal(await ghCard.count(), 0)
      assert.equal(await gmailCard.count(), 1)
      await status.click()
      await page.getByRole('option', { name: '已安装', exact: true }).click()
      assert.equal(await ghCard.count(), 1)
      assert.equal(await gmailCard.count(), 0)
      await status.click()
      await page.getByRole('option', { name: '全部状态' }).click()
      await nav.getByRole('button', { name: /^全部/ }).click()
      await page.evaluate(() => document.fonts.ready)
      await page.getByRole('group', { name: '插件', exact: true }).waitFor()
      await page
        .locator('[data-plugin-id="people"]')
        .getByText('人才中心', { exact: true })
        .waitFor()
      await page
        .locator('[data-plugin-id="@velaros-ai/skill-computeruse"]')
        .getByText('电脑操作', { exact: true })
        .waitFor()
      await page.getByText('插件开发', { exact: true }).waitFor()
      const search = page.getByLabel('搜索名称、用途或来源')
      await search.fill('工具与技能管理')
      await page.locator('[data-plugin-id="people"]').waitFor({ state: 'detached' })
      await page.evaluate(() => window.featureRemovalProof.guidePlugin())
      await page.locator('[data-plugin-id="people"]').waitFor()
      await page.evaluate(() => window.featureRemovalProof.leavePlugin())
      await page.locator('[data-plugin-id="people"]').waitFor({ state: 'detached' })
      assert.equal(await search.inputValue(), '工具与技能管理')
      await search.fill('')
      await page.locator('[data-plugin-id="people"]').waitFor()
      const before = await icons()
      const colors = await page
        .locator('article header [data-feature]')
        .evaluateAll((items) => items.map((item) => getComputedStyle(item).color))
      assert.equal(new Set(colors).size, catalog.length)
      assert.equal(new Set(Object.values(before)).size, catalog.length)
      const install = page.getByRole('button', { name: '安装“浏览器自动化”', exact: true })
      assert.equal(await install.innerText(), '')
      await install.focus()
      await page.getByRole('tooltip').filter({ hasText: '安装“浏览器自动化”' }).waitFor()
      await page.keyboard.press('Escape')
      await install.blur()
      await page.getByRole('tooltip').waitFor({ state: 'hidden' })
      const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      if (directory) {
        await mkdir(directory, { recursive: true })
        await page.screenshot({ path: resolve(directory, 'features.png'), fullPage: true })
      }
      const larkCard = page.locator('[data-plugin-id="@velaros-ai/skill-tool-lark-cli"]')
      const download = larkCard.getByRole('button', { name: '下载并安装“Lark CLI”' })
      await download.click()
      await larkCard.locator('button[aria-busy="true"]:disabled').waitFor()
      assert.equal(await gmailCard.getByRole('button', { name: /下载并安装/ }).isDisabled(), true)
      const request = await page.evaluate(() => {
        const proof = window.featureRemovalProof
        const requests = proof.snapshot().requests
        const index = requests.findIndex((r) => r.method === 'install' && !r.settled)
        proof.complete(index, {})
        return requests[index].input
      })
      assert.deepEqual(request, {
        localToolId: '@velaros-ai/skill-tool-lark-cli',
        requestId: request.requestId,
        allowDependencyScripts: false,
      })
      assert.match(request.requestId, /^[a-f0-9-]{36}$/)
      await publish(
        commands.map((item) =>
          item.id === request.localToolId
            ? { ...item, localTool: { ...item.localTool, available: true } }
            : item
        )
      )
      await larkCard.getByText('已安装', { exact: true }).waitFor()
      assert.equal(await download.count(), 0)
      const gmailDownload = gmailCard.getByRole('button', { name: /下载并安装/ })
      await gmailDownload.click()
      await gmailCard.locator('button[aria-busy="true"]').waitFor()
      await page.evaluate(() => {
        const proof = window.featureRemovalProof
        const index = proof
          .snapshot()
          .requests.findIndex((r) => r.method === 'install' && !r.settled)
        proof.complete(index, { failure: 'Offline' })
      })
      await gmailDownload.waitFor()
      assert.ok(await gmailDownload.isEnabled())
      await gmailCard.getByText('未安装', { exact: true }).waitFor()
      await page.evaluate(() => window.featureRemovalProof.changed())
      await publish([
        ...catalog.map((item) => ({
          ...item,
          installed: true,
          enabled: true,
          generation: randomUUID(),
        })),
        { id: 'unlisted-example' },
      ])
      const after = await icons()
      for (const feature of catalog) {
        assert.notEqual(before[feature.id], after['unlisted-example'])
        assert.equal(before[feature.id], after[feature.id])
      }
      const pairs = await page.locator('article footer:has([role="switch"])').evaluateAll((items) =>
        items.map((footer) => {
          const button = footer.querySelector('button[aria-haspopup="dialog"]')
          const toggle = footer.querySelector('[role="switch"]')
          return (
            button.getBoundingClientRect().right <= toggle.getBoundingClientRect().left &&
            !!(button.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING)
          )
        })
      )
      assert.equal(pairs.length, catalog.length)
      assert.ok(pairs.every(Boolean))
      const remove = page
        .locator('article footer')
        .getByRole('button', { name: '卸载', exact: true })
      assert.equal(await remove.count(), 0)
      if (directory)
        await page
          .locator('article[data-plugin-id="@velaros-ai/skill-browser"]')
          .screenshot({ path: resolve(directory, 'installed-plugin.png') })
      assert.deepEqual(errors, [])
    }
  )
})
