// 用途：验证人才中心的招募、内联选择、稳定头像与失败重试，保存设计对照截图。
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import templates from '../../../../../fixtures/personTemplates.json'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const boundaryModules = {
  '@test/peopleCatalog': `export const ServerPersonTemplates = ${JSON.stringify(templates)}`,
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'ready', snapshot: { account: { id: 'members-browser-proof' } } } } }`,
  '@/contexts/GlobalMessageContext': `export function useGlobalMessage() { return { error: () => {} } }`,
  '@/hooks/app/provider/AppConfigProvider': `export function useAppConfig() { return { memory: { config: { enabled: true, provider: 'local', mem0: { apiKey: '' } }, isReady: true, isLoading: false, isSaving: false, issue: null } } }`,
  '@/ipc': `const call=(kind,request)=>Promise.resolve(window.teamUiProof.invoke(kind,request));const listen=(kind,handler)=>window.teamUiProof.subscribe(kind,handler);
    export const rendererIpc={people:{listPeople:()=>call('people.list'),listPersonTemplates:()=>call('templates.list'),createPerson:request=>call('people.create',request),onPeopleChanged:handler=>listen('people',handler)},
    settings:{listFeatures:()=>call('features.list'),onFeaturesChanged:handler=>listen('features',handler),listMemoryEntries:request=>call('memory.entries',request)},
    app:{account:{onCloudAccountSnapshotChanged:handler=>listen('account',handler),onCloudAccountSessionInvalidated:handler=>listen('invalidated',handler)}}};`,
}

test(
  '从简历直接创建独立成员，默认姓名和头像可用，个性化配置随创建入库',
  { timeout: 45000 },
  async () => {
    await withRendererBrowser(
      {
        fixturePath: '/tests/src/renderer/features/teams/browser/index.html',
        boundaryModules,
        plugins: [tailwindcss()],
      },
      async ({ page, url, errors }) => {
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(url)
        await page.getByText('还没有成员，去人才库选择一份简历开始。', { exact: true }).waitFor()
        const readHeaderControls = async () => {
          const header = page.locator('header')
          const search = await header.getByRole('textbox').boundingBox()
          const tabs = await header.getByRole('tablist').boundingBox()
          assert(search && tabs)
          return { search, tabs }
        }
        const headerControls = await readHeaderControls()
        assert.equal(await page.locator('header').getByRole('heading').count(), 0)
        assert(headerControls.tabs.x + headerControls.tabs.width <= headerControls.search.x)
        assert.equal(
          headerControls.tabs.y + headerControls.tabs.height / 2,
          headerControls.search.y + headerControls.search.height / 2
        )
        const members = page.getByRole('region', { name: '我的成员', exact: true })
        assert.equal(await members.getByRole('button', { name: '招募', exact: true }).count(), 0)
        assert.equal(
          (await page.evaluate(() => window.teamUiProof.snapshot())).calls.filter(
            (call) => call.kind === 'templates.list'
          ).length,
          0
        )
        await page.getByRole('tab', { name: /^人才库/u }).click()
        await page.getByRole('tab', { name: /^人才库/u, selected: true }).waitFor()
        assert.equal(
          await page.getByRole('tab', { name: /^人才库/u }).getAttribute('aria-selected'),
          'true'
        )
        assert.deepEqual(await readHeaderControls(), headerControls)
        const sample = templates[0]
        const openCreation = async () => {
          await page.getByRole('button', { name: `查看${sample.name}的简历`, exact: true }).click()
          await page.getByRole('region', { name: sample.name, exact: true }).waitFor()
          await page.getByRole('button', { name: '招募', exact: true }).click()
          const dialog = page.getByRole('dialog', { name: '创建成员', exact: true })
          await dialog.waitFor()
          return dialog
        }
        const creation = await openCreation()
        const name = creation.getByLabel('姓名', { exact: true })
        assert((await name.inputValue()).length > 0)
        assert.notEqual(await name.inputValue(), sample.name)
        await name.fill('林澈')
        await creation.getByText('个性化设置', { exact: true }).click()
        await creation.getByLabel('补充工作要求', { exact: true }).fill('完成后先总结实现结果。')
        await creation.getByRole('combobox', { name: '表达方式', exact: true }).click()
        await page.getByRole('option', { name: '详细说明', exact: true }).click()
        await creation.getByRole('checkbox', { name: '资料整理', exact: true }).check()
        await page.evaluate(() => window.teamUiProof.holdNextCreate())
        const submit = creation.getByRole('button', { name: '创建成员', exact: true })
        await submit.click()
        assert.equal(await submit.isDisabled(), true)
        await page.waitForFunction(() => window.teamUiProof.snapshot().pending === 1)
        await page.evaluate(() => window.teamUiProof.releaseCreate())
        await page.getByRole('heading', { name: '林澈', exact: true }).waitFor()
        assert.equal(await page.locator('main [data-slot="tag"]').count(), 0)
        assert.deepEqual(await readHeaderControls(), headerControls)
        assert.equal(
          await page.getByRole('tab', { name: /^我的成员/u }).getAttribute('aria-selected'),
          'true'
        )
        let snapshot = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(snapshot.people.length, 1)
        assert.deepEqual(snapshot.calls.find((call) => call.kind === 'people.create').request, {
          templateId: sample.id,
          name: '林澈',
          extraInstructions: '完成后先总结实现结果。',
          responseStyle: 'detailed',
          capabilities: [...sample.configuration.capabilities, 'sample-feature'],
        })
        await page.getByRole('button', { name: '查看林澈', exact: true }).click()
        const profile = page.getByRole('region', { name: '林澈', exact: true })
        await profile.getByText('完成后先总结实现结果。', { exact: true }).waitFor()
        assert.equal(await profile.locator('[data-slot="tag"]').count(), 0)
        const portrait = await profile.locator('img').getAttribute('src')
        assert(portrait?.includes('portrait-'))
        assert.equal(
          await page
            .getByRole('button', { name: '查看林澈', exact: true })
            .locator('img')
            .getAttribute('src'),
          portrait
        )
        assert.equal(
          (await page.evaluate(() => window.teamUiProof.snapshot())).calls.filter(
            (call) => call.kind === 'memory.entries'
          ).length,
          0
        )
        await profile.getByRole('button', { name: '查看记忆', exact: true }).click()
        const memory = page.getByRole('dialog', { name: '林澈的记忆', exact: true })
        await memory.getByText('林澈的工作偏好', { exact: true }).waitFor()
        const memoryRead = (await page.evaluate(() => window.teamUiProof.snapshot())).calls.find(
          (call) => call.kind === 'memory.entries'
        )
        assert.equal(memoryRead.request.personId, snapshot.people[0].id)
        const drawerBounds = await memory.boundingBox()
        assert(drawerBounds && drawerBounds.x > 0 && drawerBounds.x + drawerBounds.width === 1440)
        await page.keyboard.press('Escape')
        await memory.waitFor({ state: 'hidden' })
        await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '查看记忆')
        assert(
          await profile
            .getByRole('button', { name: '查看记忆', exact: true })
            .evaluate((button) => button === document.activeElement)
        )
        await page.getByRole('tab', { name: /^人才库/u }).click()
        const second = await openCreation()
        await second.getByLabel('姓名', { exact: true }).fill('江禾')
        await page.evaluate(() => window.teamUiProof.failNextCreate())
        await second.getByRole('button', { name: '创建成员', exact: true }).click()
        await second.getByRole('alert').waitFor()
        assert.equal(await second.getByLabel('姓名', { exact: true }).inputValue(), '江禾')
        await second.getByRole('button', { name: '创建成员', exact: true }).click()
        await page.getByRole('heading', { name: '江禾', exact: true }).waitFor()
        snapshot = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(snapshot.people.length, 2)
        assert.notEqual(snapshot.people[0].id, snapshot.people[1].id)
        assert(!snapshot.people[1].configuration.instructions.includes('完成后先总结实现结果。'))
        assert(
          snapshot.calls.every((call) =>
            [
              'people.list',
              'templates.list',
              'people.create',
              'features.list',
              'memory.entries',
            ].includes(call.kind)
          )
        )
        const search = page.getByRole('textbox', { name: '搜索成员', exact: true })
        const memberRows = page
          .getByRole('navigation', { name: '我的成员', exact: true })
          .getByRole('button')
        const templateRows = page
          .getByRole('navigation', { name: '人才库', exact: true })
          .getByRole('button')
        await search.fill('林澈')
        assert.equal(await memberRows.count(), 1)
        const reads = snapshot.calls.filter((call) => call.kind === 'people.list').length
        await page.getByRole('tab', { name: /^人才库/u }).click()
        const profileSearch = page.getByRole('textbox', { name: '搜索人才', exact: true })
        await profileSearch.fill(sample.name)
        assert.equal(await templateRows.count(), 1)
        await page.getByRole('tab', { name: /^我的成员/u }).click()
        assert.equal(await search.inputValue(), '林澈')
        assert.equal(await memberRows.count(), 1)
        assert.equal(await profile.locator('img').getAttribute('src'), portrait)
        await search.fill('不存在的成员')
        await page.getByText('没有找到相关成员', { exact: true }).waitFor()
        await page.getByRole('button', { name: '清除搜索', exact: true }).click()
        assert.equal(await search.inputValue(), '')
        assert.equal(await memberRows.count(), 2)
        await page.getByRole('tab', { name: /^人才库/u }).click()
        assert.equal(await profileSearch.inputValue(), sample.name)
        await page.getByRole('tab', { name: /^我的成员/u }).click()
        snapshot = await page.evaluate(() => window.teamUiProof.snapshot())
        assert.equal(snapshot.calls.filter((call) => call.kind === 'people.list').length, reads)
        await page.evaluate(() => window.teamUiProof.disconnectTemplates())
        await page.getByRole('tab', { name: /^人才库/u }).click()
        await page.getByRole('alert').waitFor()
        await page.getByRole('tab', { name: /^我的成员/u }).click()
        await page.getByRole('alert').waitFor({ state: 'hidden' })
        assert.equal(await page.getByRole('alert').count(), 0)
        assert.equal(await memberRows.count(), 2)
        assert.equal(
          (await page.evaluate(() => window.teamUiProof.snapshot())).calls.filter(
            (call) => call.kind === 'people.list'
          ).length,
          reads
        )
        await search.fill('')
        const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
        if (directory) {
          await mkdir(directory, { recursive: true })
          await page.screenshot({ path: join(directory, '团队成员.png') })
        }
        await page.setViewportSize({ width: 390, height: 844 })
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
        )
        if (directory) await page.screenshot({ path: join(directory, '团队成员-窄屏.png') })
        if (directory) {
          await page.setViewportSize({ width: 1487, height: 1058 })
          await page.evaluate(() => window.teamUiProof.seedDesignRoster())
          await page.getByRole('heading', { name: '程墨', exact: true }).waitFor()
          await page.evaluate(() =>
            Promise.all([...document.images].map((image) => image.decode()))
          )
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          })
          await writeFile(
            join(directory, 'layout.json'),
            JSON.stringify(
              await page.evaluate(() =>
                [
                  ...document.querySelectorAll(
                    'main, header, header input, header [role="tablist"], main h3, main nav[aria-label="我的成员"]'
                  ),
                ].map((element) => ({
                  text: element.textContent?.slice(0, 24),
                  font: getComputedStyle(element).fontFamily,
                  size: getComputedStyle(element).fontSize,
                  lineHeight: getComputedStyle(element).lineHeight,
                  bounds: element.getBoundingClientRect().toJSON(),
                }))
              ),
              null,
              2
            )
          )
          const cdp = await page.context().newCDPSession(page)
          try {
            await cdp.send('DOM.enable')
            await cdp.send('CSS.enable')
            const document = await cdp.send('DOM.getDocument')
            const headingNode = await cdp.send('DOM.querySelector', {
              nodeId: document.root.nodeId,
              selector: 'main h3',
            })
            const fonts = await cdp.send('CSS.getPlatformFontsForNode', {
              nodeId: headingNode.nodeId,
            })
            await writeFile(join(directory, 'fonts.json'), JSON.stringify(fonts, null, 2))
          } finally {
            await cdp.detach()
          }
          await page.screenshot({ path: join(directory, '人才中心-设计对照.png') })
          await page.locator('header').screenshot({ path: join(directory, '人才中心-头部.png') })
          await page
            .getByRole('region', { name: '程墨', exact: true })
            .screenshot({ path: join(directory, '人才中心-档案.png') })
          await page.setViewportSize({ width: 975, height: 780 })
          await page.evaluate(() => window.teamUiProof.seedDesignRoster(true))
          await page.waitForFunction(
            () =>
              document.querySelector('nav[aria-label="我的成员"]')?.querySelectorAll('button')
                .length === 1
          )
          await page.evaluate(async () => {
            await Promise.all([...document.images].map((image) => image.decode()))
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          })
          await page.screenshot({ path: join(directory, '人才中心-常规尺寸.png') })
          await writeFile(
            join(directory, 'compact-layout.json'),
            JSON.stringify(
              await page.evaluate(() =>
                [
                  ...document.querySelectorAll(
                    'header input, header [role="tablist"], main nav[aria-label="我的成员"], section[aria-label="程墨"] h3, section[aria-label="程墨"] > p, section[aria-label="程墨"] img'
                  ),
                ].map((element) => ({
                  text: element.textContent?.slice(0, 24),
                  size: getComputedStyle(element).fontSize,
                  lineHeight: getComputedStyle(element).lineHeight,
                  bounds: element.getBoundingClientRect().toJSON(),
                }))
              ),
              null,
              2
            )
          )
          await page.getByRole('button', { name: '查看记忆', exact: true }).click()
          const memory = page.getByRole('dialog', { name: '程墨的记忆', exact: true })
          await memory.getByText('程墨的工作偏好', { exact: true }).waitFor()
          await page.screenshot({ path: join(directory, '成员记忆-侧栏.png') })
          await page.setViewportSize({ width: 390, height: 844 })
          const bounds = await memory.boundingBox()
          assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391)
          await page.screenshot({ path: join(directory, '成员记忆-窄屏.png') })
          await page.keyboard.press('Escape')
        }
        assert.deepEqual(snapshot.unhandled, [])
        assert.deepEqual(errors, [])
      }
    )
  }
)
