// 用途：验证真实能力卡片的详情、说明读取与版本更新，失效选择和迟到回执不复活旧内容。
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

import { boundaryModules, fixturePath } from './browserFixture.mjs'

test('Feature cards open versioned details without offering uninstall', {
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
      const initial = await next('list', () => proof('mount'))
      await complete(initial, { catalog: 'installed' })
      const pick = () => page.getByRole('button', { name: 'Import folder' }).click()
      const cancelled = await next('pick', pick)
      await complete(cancelled, { directory: null })
      assert.ok(!(await snapshot()).requests.some((item) => item.method === 'install'))
      const selected = await next('pick', pick)
      const directory = '/home/me/.agents/skills/review'
      const install = await next('install', () => complete(selected, { directory }))
      const request = (await snapshot()).requests[install].input
      assert.equal(request.path, directory)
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
          category: 'tool',
          builtin: true,
          description: 'Interact with apps, windows and controls on your desktop.',
        },
        {
          id: '@velaros-ai/skill-office',
          name: 'Office',
          category: 'tool',
          builtin: true,
          description: 'Create and preview Word, PowerPoint, Excel and PDF files.',
        },
        {
          id: 'visualization',
          name: 'Visualization',
          category: 'extension',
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
        { id: 'handoff', name: 'Handoff', category: 'skill', description: 'Summarize a handoff.' },
        {
          id: 'report',
          name: 'Weekly report',
          category: 'skill',
          description: 'Draft a weekly report.',
        },
        {
          id: 'convert',
          name: 'MarkItDown',
          category: 'tool',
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
        converter.getByRole('button', { name: 'Install MarkItDown', exact: true }).click()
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
      await page.getByRole('combobox', { name: 'Plugin status' }).click()
      await page.getByRole('option', { name: 'Needs attention' }).click()
      assert.equal(await page.getByRole('article').count(), 1)
      await search.fill('missing-skill')
      await page.getByRole('button', { name: 'Clear filters' }).click()
      assert.equal(await page.getByRole('article').count(), sampleFeatures.length)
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
      assert.equal(await details.getByText('Loading plugin instructions…').isVisible(), true)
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
        await details.getByRole('heading', { name: 'Plugin instructions', exact: true }).count(),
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
        .getByText('Install this plugin to view its full instructions.', { exact: true })
        .waitFor()
      assert.equal(
        (await snapshot()).requests.length,
        beforeUninstalled,
        'uninstalled details do not read runtime files'
      )
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
      await publish({ catalog: 'installed' })
      const uninstall = page.getByRole('button', { name: 'Uninstall', exact: true })
      assert.equal(await uninstall.count(), 0)
      await publish({ failure: 'Fixture catalog read failed.' })
      assert.equal(await uninstall.count(), 0)
      await publish({ catalog: 'builtin' })
      assert.equal(await uninstall.count(), 0)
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
            enabled: true,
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
      await page.getByRole('combobox', { name: '插件状态' }).click()
      await page.getByRole('option', { name: '待处理' }).click()
      assert.equal(await card.count(), 2)
      if (directory)
        await page
          .locator('article[data-plugin-id="convert"]')
          .screenshot({ path: resolve(directory, 'update.png') })
      const update = page.getByRole('button', { name: '更新“MarkItDown”', exact: true })
      assert.equal(await update.innerText(), '')
      assert.equal(await update.locator('svg').count(), 1)
      const hint = page.getByText('（可更新）', { exact: true })
      assert.ok(
        await hint.evaluate((element) => {
          const label = element.parentElement
          return (
            label.textContent === '已安装（可更新）' &&
            element.getBoundingClientRect().left > label.getBoundingClientRect().left &&
            element.getBoundingClientRect().top < label.getBoundingClientRect().bottom &&
            parseFloat(getComputedStyle(element).fontSize) <= 11
          )
        })
      )
      assert.ok(
        await update.evaluate((button) => {
          const footer = button.closest('footer')
          const toggle = footer.querySelector('[role="switch"]').getBoundingClientRect()
          return (
            button.getBoundingClientRect().right <= toggle.left &&
            Math.abs(footer.getBoundingClientRect().right - toggle.right) < 1
          )
        })
      )
      await update.hover()
      await page.getByRole('tooltip').filter({ hasText: '可更新至 1.1.0' }).waitFor()
      await update.click()
      const requests = await page.evaluate(() => window.featureRemovalProof.snapshot().requests)
      assert.equal(requests.at(-1).input.distributionId, 'markitdown')
      assert.equal(requests.at(-1).input.updateVersion, '1.1.0')
      await page.evaluate(
        (index) => window.featureRemovalProof.complete(index, {}),
        requests.length - 1
      )
      await page.waitForFunction(
        () => window.featureRemovalProof.snapshot().requests.at(-1).method === 'list'
      )
      await page.evaluate(() => {
        const proof = window.featureRemovalProof
        proof.complete(proof.snapshot().requests.length - 1, {
          features: [
            {
              id: 'convert',
              name: 'MarkItDown',
              version: '1.1.0',
              distributionId: 'markitdown',
              availableVersion: '1.1.0',
            },
          ],
        })
      })
      await card.last().waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('button', { name: /更新|卸载/ }).count(), 0)
      assert.deepEqual(errors, [])
    }
  )
})

test('download cards use transferred bytes and recover concurrent downloads after reloading settings', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      const call = (name, input) =>
        page.evaluate(({ name, input }) => window.featureRemovalProof[name](input), { name, input })
      const catalog = ['office', 'speech'].map((name) => ({
        id: `@velaros-ai/skill-${name}`,
        name,
        distributionId: name,
        installed: false,
        generation: null,
      }))
      const mount = async () => {
        await page.waitForFunction(() => !!window.featureRemovalProof)
        await call('mount')
        await page.evaluate(
          (features) => window.featureRemovalProof.complete(0, { features }),
          catalog
        )
      }
      const progress = (featureId, phase, receivedBytes, totalBytes) => ({
        featureId,
        phase,
        receivedBytes,
        totalBytes,
      })
      await page.goto(`${url}?progress`)
      await mount()
      await call('distributionsRefreshed', false)
      assert.equal((await call('snapshot')).notices.length, 0)
      const card = (name) =>
        page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
      const office = card('office'),
        speech = card('speech')
      await office.getByRole('button', { name: 'Install office', exact: true }).click()
      const { requestId } = (await call('snapshot')).requests.at(-1).input
      const current = {
        ...progress('@velaros-ai/skill-office', 'downloading', 240, 1000),
        requestId,
      }
      const unknown = progress('@velaros-ai/skill-speech', 'downloading', 75)
      await call('progress', current)
      await call('hydrate', [
        progress('@velaros-ai/skill-office', 'downloading', 10, 1000),
        unknown,
      ])
      const bar = (section) => section.getByRole('progressbar')
      await office.getByText('Downloaded 240 B / 1000 B · 24%').waitFor()
      assert.equal(await bar(office).getAttribute('value'), '240')
      await speech.getByText('Downloaded 75 B').waitFor()
      assert.equal(await bar(speech).getAttribute('value'), null)
      assert.equal(await bar(speech).getAttribute('max'), null)
      await office.getByRole('button', { name: 'Pause download of office' }).click()
      assert.deepEqual((await call('snapshot')).requests.at(-1).input, { requestId, paused: true })
      await page.reload()
      await mount()
      await call('progress', progress('@velaros-ai/skill-speech', 'failed', 75))
      await call('hydrate', [{ ...current, phase: 'paused' }, unknown])
      await office.getByRole('button', { name: 'Resume download of office' }).click()
      assert.deepEqual((await call('snapshot')).requests.at(-1).input, { requestId, paused: false })
      await call('progress', current)
      await office.getByRole('button', { name: 'Pause download of office' }).waitFor()
      await page.evaluate(() => window.featureRemovalProof.complete(1, {}))
      await office.getByText('Downloaded 240 B / 1000 B · 24%').waitFor()
      assert.equal(await bar(speech).count(), 0)
      assert.equal(
        await speech.getByRole('button', { name: 'Install speech', exact: true }).isDisabled(),
        true
      )
      const mib = 1024 ** 2
      const total = 119 * mib
      await call('progress', progress(current.featureId, 'downloading', 36 * mib, total))
      await office.getByText('Downloaded 36 MiB / 119 MiB · 30%').waitFor()
      assert.equal(await bar(office).getAttribute('max'), String(total))
      // Rounding the displayed size to 119 MiB must not report a completed download.
      await call('progress', progress(current.featureId, 'downloading', total - 1, total))
      await office.getByText('Downloaded 119 MiB / 119 MiB · 99%').waitFor()
      assert.equal(await bar(office).getAttribute('value'), String(total - 1))
      await call('progress', progress(current.featureId, 'verifying', total, total))
      await office.getByRole('status').filter({ hasText: 'Verifying…' }).waitFor()
      await call('progress', progress(current.featureId, 'installing', total, total))
      await office.getByRole('status').filter({ hasText: 'Installing…' }).waitFor()
      await call('progress', progress(current.featureId, 'completed', total, total))
      await office.getByRole('status').waitFor({ state: 'detached' })
      await speech.getByRole('button', { name: 'Install speech', exact: true }).click()
      await call('progress', unknown)
      await call('progress', progress('@velaros-ai/skill-speech', 'failed', 75))
      await page.evaluate(() =>
        window.featureRemovalProof.complete(2, { failure: 'Download interrupted' })
      )
      await page.waitForFunction(() => window.featureRemovalProof.snapshot().notices.length === 1)
      assert.equal(
        await speech.getByRole('button', { name: 'Install speech', exact: true }).isEnabled(),
        true
      )
      await call('distributionsRefreshed', true)
      await page.waitForFunction(
        () => window.featureRemovalProof.snapshot().requests.at(-1).method === 'list'
      )
      await call('unmount')
      assert.equal((await call('snapshot')).progressSubscriptions, 0)
      assert.equal((await call('snapshot')).distributionReads, 1)
      assert.deepEqual(errors, [])
    }
  )
})

test('目录、详情与安装操作跨语言保留同一能力身份', { timeout: 60000 }, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      const call = (method, ...args) =>
        page.evaluate(({ method, args }) => window.featureRemovalProof[method](...args), {
          method,
          args,
        })
      const complete = async (method, data) => {
        await page.waitForFunction(
          (method) =>
            window.featureRemovalProof
              .snapshot()
              .requests.some((r) => r.method === method && !r.settled),
          method
        )
        const requests = (await call('snapshot')).requests
        const index = requests.findIndex((r) => r.method === method && !r.settled)
        await call('complete', index, data)
        return requests[index].input
      }
      const available = {
        id: '@velaros-ai/skill-atlas',
        distributionId: 'atlas',
        installed: false,
        generation: null,
        delivery: 'external',
        name: 'Atlas sonore',
        description: 'Recense les enregistrements.',
        defaultLocale: 'fr-FR',
        translations: {
          'en-GB': { name: 'British atlas', description: 'British recordings.' },
          'en-US': { name: 'Sound atlas', description: 'Index field recordings.' },
          zh: { name: '声音图鉴', description: '编目实地录音。' },
        },
      }
      const single = {
        id: 'cartes',
        name: 'Cartes',
        description: 'Dessine les cartes.',
        delivery: 'external',
      }
      const generation = 'aa45331c-c1a5-45fd-85ea-1ae5cc97f358'
      await page.goto(url)
      await page.waitForFunction(() => !!window.featureRemovalProof)
      await call('mount')
      await complete('list', { features: [available, single] })
      const search = page.getByPlaceholder('Search name, use, or source')
      await search.fill('field recordings')
      await page.getByRole('heading', { name: 'Sound atlas' }).waitFor()
      assert.equal(await page.getByRole('article').count(), 1)
      await search.fill('')
      await page.getByText('Dessine les cartes.').waitFor()
      await page.getByRole('button', { name: 'View details for Sound atlas' }).click()
      await page
        .getByRole('dialog', { name: 'Sound atlas' })
        .getByText('Index field recordings.')
        .waitFor()
      await call('setLocale', 'zh-CN')
      await page.getByRole('dialog', { name: '声音图鉴' }).getByText('编目实地录音。').waitFor()
      await page.keyboard.press('Escape')
      await page.getByText(single.description).waitFor()
      assert.equal((await call('snapshot')).requests.length, 1)
      await page.getByRole('button', { name: '安装“声音图鉴”', exact: true }).click()
      const request = await complete('install', {})
      assert.equal(request.distributionId, 'atlas')
      await complete('list', {
        features: [{ ...available, installed: true, enabled: true, generation }, single],
      })
      await page.getByRole('switch', { name: '启用声音图鉴' }).waitFor()
      await page.getByRole('button', { name: '查看“声音图鉴”详情' }).click()
      assert.deepEqual(await complete('instructions', { instructions: 'Mode opératoire.' }), {
        id: available.id,
        generation,
      })
      await call('setLocale', 'en-US')
      await page
        .getByRole('dialog', { name: 'Sound atlas' })
        .getByText('Mode opératoire.')
        .waitFor()
      assert.deepEqual(
        (await call('snapshot')).requests.map((r) => r.method),
        ['list', 'install', 'list', 'instructions']
      )
      await page.keyboard.press('Escape')
      assert.equal(await page.getByRole('button', { name: 'Uninstall' }).count(), 0)
      // 离线打开后恢复网络，切回窗口即可发现新发布的版本。
      await call('distributionsRefreshed', false)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      const installed = { ...available, installed: true, enabled: false, generation }
      await complete('list', { features: [installed, single] })
      assert.equal((await call('snapshot')).distributionReads, 2)
      await call('distributionsRefreshed', true)
      await complete('list', { features: [{ ...installed, availableVersion: '1.2.0' }, single] })
      await page.getByRole('button', { name: 'Update Sound atlas' }).waitFor()
      assert.equal(await page.getByRole('switch').isChecked(), false)
      assert.deepEqual(errors, [])
    }
  )
})
