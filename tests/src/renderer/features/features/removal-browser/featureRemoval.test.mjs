// 用途：验证真实能力卡片的详情、说明读取与卸载确认，失效选择和迟到回执不复活旧内容。
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/features/removal-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { system:{pickDirectory:()=>window.featureRemovalProof.request('pick')},settings: {
      installFeature: input=>window.featureRemovalProof.request('install',input),
      listFeatures: () => window.featureRemovalProof.request('list'),
      readFeatureInstructions: selection => window.featureRemovalProof.request('instructions', selection),
      onFeaturesChanged: listener => window.featureRemovalProof.subscribe(listener),
      removeFeature: id => window.featureRemovalProof.request('remove', id),
    } };
  `,
  '@/contexts/GlobalMessageContext':
    'export const useGlobalMessage = () => window.featureRemovalProof.message;',
}

test('Feature cards open versioned details and keep uninstall consent tied to the current catalog', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 969, height: 750 })
      await page.goto(url)
      await page.waitForFunction(() => !!window.featureRemovalProof)
      const proof = (method) =>
        page.evaluate((method) => window.featureRemovalProof[method](), method)
      const snapshot = () => proof('snapshot')
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
      const complete = async (index, response) => {
        await page.evaluate(
          ({ index, response }) => window.featureRemovalProof.complete(index, response),
          { index, response }
        )
        await settle()
      }
      const next = async (method, action) => {
        const first = (await snapshot()).requests.length
        await action()
        await page.waitForFunction(
          ({ first, method }) =>
            window.featureRemovalProof
              .snapshot()
              .requests.slice(first)
              .some((request) => request.method === method),
          { first, method }
        )
        return (await snapshot()).requests.findIndex(
          (request, index) => index >= first && request.method === method
        )
      }
      const publish = async (response) => {
        const index = await next('list', () => proof('changed'))
        await complete(index, response)
      }
      const dialog = page.getByRole('dialog', { name: 'Uninstall', exact: true })
      const selectRemoval = async () => {
        await page.getByRole('button', { name: 'Uninstall', exact: true }).click()
        await dialog.waitFor({ state: 'visible' })
        await dialog
          .getByText(
            /removes it from all members’ default capabilities.*every chat, including queued messages/
          )
          .waitFor()
      }

      const initial = await next('list', () => proof('mount'))
      await complete(initial, { catalog: 'installed' })
      const pick = () => page.getByRole('button', { name: 'Import Codex skill' }).click()
      const cancelled = await next('pick', pick)
      const refresh = await next('list', () => complete(cancelled, { directory: null }))
      await complete(refresh, {})
      assert.ok(!(await snapshot()).requests.some((item) => item.method === 'install'))
      const selected = await next('pick', pick)
      const directory = '/home/me/.agents/skills/review'
      const install = await next('install', () => complete(selected, { directory }))
      const request = (await snapshot()).requests[install].input
      assert.equal(request.codexDirectory, directory)
      assert.equal(request.allowDependencyScripts, false)
      assert.ok(request.requestId)
      const installed = await next('list', () => complete(install, {}))
      await complete(installed, {})
      const capture = async (filename) => {
        const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
        if (!directory) return
        await mkdir(directory, { recursive: true })
        await page.screenshot({ path: resolve(directory, filename) })
      }
      const sampleFeatures = [
        {
          id: '@velaros-ai/skill-computeruse',
          name: 'Computer use',
          builtin: true,
          description: 'Interact with apps, windows and controls on your desktop.',
        },
        {
          id: '@velaros-ai/skill-office',
          name: 'Office',
          builtin: true,
          description: 'Create and preview Word, PowerPoint, Excel and PDF files.',
        },
        {
          id: 'visualization',
          name: 'Visualization',
          builtin: true,
          description: 'Explain data and processes with charts, diagrams and interactive views.',
        },
        {
          id: 'review',
          name: 'Code review',
          source: 'codex',
          description: 'Check pull requests and review the evidence behind each change.',
          diagnostics: ['Configure a tool'],
        },
        {
          id: 'notes',
          name: 'Meeting notes',
          source: 'markdown',
          description: 'Summarize decisions and turn meeting notes into action items.',
        },
        {
          id: 'convert',
          name: 'MarkItDown',
          distributionId: 'convert',
          installed: false,
          generation: null,
          description: 'Convert files and documents into Markdown.',
        },
      ]
      await publish({ features: sampleFeatures })
      const cards = page.getByRole('article')
      const firstWidth = (await cards.first().boundingBox()).width
      assert.equal(
        await cards.evaluateAll(
          (items) => items.filter((item) => item.offsetTop === items[0].offsetTop).length
        ),
        4
      )
      await capture('feature-list.png')
      const converter = cards.filter({ has: page.getByRole('heading', { name: 'MarkItDown' }) })
      const remoteInstall = await next('install', () =>
        converter.getByRole('button', { name: 'Install', exact: true }).click()
      )
      const progress = converter.getByRole('button', { name: 'Installing…', exact: true })
      await progress.waitFor()
      assert.equal(await progress.getAttribute('aria-busy'), 'true')
      assert.equal(await progress.isDisabled(), true)
      assert.equal(await page.getByText('Importing…', { exact: true }).count(), 0)
      const refreshed = await next('list', () => complete(remoteInstall, {}))
      await complete(refreshed, { features: sampleFeatures })
      const search = page.getByRole('searchbox')
      await search.fill('codex')
      assert.equal(await page.getByRole('article').count(), 1)
      await page.getByRole('heading', { name: 'Code review' }).waitFor()
      assert.equal((await cards.first().boundingBox()).width, firstWidth)
      await search.fill('')
      await page.getByRole('button', { name: /Needs attention/ }).click()
      assert.equal(await page.getByRole('article').count(), 1)
      await search.fill('missing-skill')
      await page.getByRole('button', { name: 'Clear filters' }).click()
      assert.equal(await page.getByRole('article').count(), 6)
      await page.setViewportSize({ width: 390, height: 740 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.ok((await cards.nth(1).boundingBox()).y > (await cards.first().boundingBox()).y)
      await capture('feature-narrow.png')
      await page.setViewportSize({ width: 969, height: 750 })
      await publish({ catalog: 'installed' })
      const details = page.getByRole('dialog', { name: 'Review', exact: true })
      const openDetails = page.getByRole('button', {
        name: 'View details for Review',
        exact: true,
      })
      const instructions = await next('instructions', () => openDetails.click())
      await details.waitFor({ state: 'visible' })
      assert.equal(await details.getByText('Loading Feature instructions…').isVisible(), true)
      assert.deepEqual((await snapshot()).requests[instructions].input, {
        id: 'review',
        generation: '78c20cd6-65ef-45d8-81d7-cfca172685fb',
      })
      await complete(instructions, {
        instructions: '# Evidence guide\n\nCheck the **original evidence**.',
      })
      await details.getByRole('heading', { name: 'Evidence guide', exact: true }).waitFor()
      assert.equal(await details.getByText('original evidence', { exact: true }).isVisible(), true)
      assert.equal(await details.getByText('Installed', { exact: true }).count(), 0)
      assert.equal(
        await details.getByRole('heading', { name: 'Feature instructions', exact: true }).count(),
        0
      )
      await capture('feature-details.png')
      await page.setViewportSize({ width: 390, height: 750 })
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      )
      await capture('feature-details-narrow.png')
      await page.setViewportSize({ width: 969, height: 750 })
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })

      await openDetails.focus()
      const failedRead = await next('instructions', () => page.keyboard.press('Enter'))
      await complete(failedRead, { failure: 'Fixture instructions read failed.' })
      await details.getByRole('alert').waitFor()
      const retried = await next('instructions', () =>
        details.getByRole('button', { name: 'Try again' }).click()
      )
      await complete(retried, { instructions: 'The retry succeeded.' })
      await details.getByText('The retry succeeded.', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })

      const lateRead = await next('instructions', () => openDetails.click())
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      const latestRead = await next('instructions', () => openDetails.click())
      await complete(latestRead, { instructions: 'Current details.' })
      await complete(lateRead, { instructions: 'Stale details.' })
      assert.equal(await details.getByText('Current details.', { exact: true }).isVisible(), true)
      assert.equal(await details.getByText('Stale details.', { exact: true }).count(), 0)
      await publish({ catalog: 'absent' })
      await details.waitFor({ state: 'hidden' })
      await publish({ catalog: 'builtin' })
      assert.equal(await details.count(), 0, 'reappearing does not reopen dismissed details')
      const officialRead = await next('instructions', () => openDetails.click())
      await complete(officialRead, { instructions: 'Official capability instructions.' })
      assert.equal(await details.getByText('Official · 1.0.0', { exact: true }).isVisible(), true)
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      await publish({ catalog: 'installed' })
      const oldVersionRead = await next('instructions', () => openDetails.click())
      const updatedRead = await next('instructions', () =>
        publish({
          features: [
            {
              version: '2.0.0',
              generation: 'd9a9350a-2c9c-49b7-bb88-77447a867df6',
            },
          ],
        })
      )
      await complete(updatedRead, { instructions: 'New version instructions.' })
      await complete(oldVersionRead, { instructions: 'Old version instructions.' })
      assert.equal(await details.getByText('2.0.0', { exact: true }).count(), 0)
      assert.equal(
        await details.getByText('New version instructions.', { exact: true }).isVisible(),
        true
      )
      assert.equal(await details.getByText('Old version instructions.', { exact: true }).count(), 0)
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      await publish({ features: [{ installed: false, generation: null }] })
      const beforeUninstalled = (await snapshot()).requests.length
      await openDetails.click()
      await details
        .getByText('Install this Feature to view its full instructions.', { exact: true })
        .waitFor()
      assert.equal(
        (await snapshot()).requests.length,
        beforeUninstalled,
        'uninstalled details do not read runtime files'
      )
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      await publish({ catalog: 'installed' })
      await selectRemoval()
      assert.equal(await details.count(), 0, 'uninstall opens only the removal confirmation')
      const removing = await next('remove', () =>
        dialog.getByRole('button', { name: 'Uninstall', exact: true }).click()
      )
      assert.equal((await snapshot()).requests[removing].input, 'review')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        (await snapshot()).requests[removing].settled,
        false,
        'closing does not cancel an accepted uninstall request'
      )
      await publish({ catalog: 'absent' })
      await complete(removing, { failure: 'Fixture collection failed after committed removal.' })
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('No Features available', { exact: true }).waitFor()
      assert.equal((await snapshot()).notices.length, 1, 'GC failure remains visible')

      await publish({ catalog: 'installed' })
      await page.getByRole('heading', { name: 'Review', exact: true }).waitFor()
      assert.equal(await dialog.count(), 0, 'the same id reappearing does not revive old consent')
      await selectRemoval()
      await publish({ catalog: 'absent' })
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        (await snapshot()).requests.filter((request) => request.method === 'remove').length,
        1
      )
      await publish({ catalog: 'installed' })
      assert.equal(await dialog.count(), 0, 'external removal also clears the selection')

      await selectRemoval()
      await publish({ failure: 'Fixture catalog read failed.' })
      assert.equal(
        await dialog.isVisible(),
        true,
        'a failed read retains the known installed target'
      )
      assert.equal((await snapshot()).notices.length, 2)
      await publish({ catalog: 'builtin' })
      await dialog.waitFor({ state: 'hidden' })
      await publish({ catalog: 'installed' })
      assert.equal(
        await dialog.count(),
        0,
        'becoming ineligible for removal clears latent selection'
      )
      await proof('unmount')
      assert.equal((await snapshot()).subscriptions, 0)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})

test('中文能力库展示内置、导入和分发来源，待处理筛选可发起更新', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      const builtins = await Promise.all(
        ['computeruse', 'office', 'project', 'visualization'].map(async (name) => ({
          ...JSON.parse(await readFile(resolve('resources/skills', name, 'feature.json'), 'utf8')),
          builtin: true,
        }))
      )
      await page.setViewportSize({ width: 910, height: 790 })
      await page.goto(url)
      await page.waitForFunction(() => !!window.featureRemovalProof)
      await page.evaluate(() => window.featureRemovalProof.mount('zh-CN'))
      await page.waitForFunction(() => window.featureRemovalProof.snapshot().requests.length === 1)
      await page.evaluate(
        (features) => window.featureRemovalProof.complete(0, { features }),
        [
          ...builtins,
          {
            id: 'audit',
            name: '代码审查',
            source: 'codex',
            description: '检查代码变更，标记潜在回归并列出需要补充的测试。',
            diagnostics: ['需要配置工具'],
          },
          {
            id: 'convert',
            name: 'MarkItDown',
            distributionId: 'markitdown',
            description: '将文档、表格与演示文稿转换为 Markdown。',
            availableVersion: '1.1.0',
          },
        ]
      )
      const card = page.getByRole('article')
      await card.last().waitFor()
      assert.equal(await card.count(), 6)
      const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      if (directory) {
        await mkdir(directory, { recursive: true })
        await page.screenshot({ path: resolve(directory, '能力库.png') })
      }
      await page.getByRole('button', { name: '查看“文档工具”详情' }).click()
      const office = page.getByRole('dialog', { name: '文档工具', exact: true })
      const instructions = await readFile(resolve('resources/skills/office/SKILL.md'), 'utf8')
      await page.waitForFunction(
        () => window.featureRemovalProof.snapshot().requests.at(-1).method === 'instructions'
      )
      await page.evaluate(
        (instructions) => window.featureRemovalProof.complete(1, { instructions }),
        instructions
      )
      const guide = office.getByText('完整说明', { exact: true })
      await guide.waitFor()
      assert.equal(await office.getByRole('button', { name: '复制任务示例' }).count(), 2)
      const heading = office.getByRole('heading', { name: 'Office', exact: true })
      assert.equal(await heading.isVisible(), false)
      if (directory) {
        await page.screenshot({ path: resolve(directory, '能力详情.png'), animations: 'disabled' })
      }
      await guide.click()
      await heading.waitFor()
      await page.keyboard.press('Escape')
      await office.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: /待处理/ }).click()
      assert.equal(await card.count(), 2)
      await page.getByRole('button', { name: '更新', exact: true }).click()
      const requests = await page.evaluate(() => window.featureRemovalProof.snapshot().requests)
      assert.equal(requests.at(-1).input.distributionId, 'markitdown')
      assert.deepEqual(errors, [])
    }
  )
})
