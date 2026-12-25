// 用途：验证创建、成员档案、记忆和开始会话，覆盖失败后的原地重试。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import templates from '../../../../../fixtures/personTemplates.json' with { type: 'json' }
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const boundaryModules = {
  '@test/peopleCatalog': `export const ServerPersonTemplates = ${JSON.stringify(templates)}`,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return { error: () => {} } }',
  '@/hooks/chat/runtime/hooks/useChat': `
    import {getDisplayedChatSession, useChatStore} from '@/hooks/chat/runtime/models/chatStore'
    import {useChatSessionActions} from '@/hooks/chat/runtime/hooks/useChatSessionActions'
    export function useChatAppShell() {
      const current = useChatStore(getDisplayedChatSession)
      const actions = useChatSessionActions({ locale:'zh-CN', flushSessionCache:()=>{}, bumpConversationVersion:()=>{} })
      return {actions, session:{currentSessionId:current.id, personId:current.personId}}
    }
  `,
  '@/hooks/app/provider/AppConfigProvider':
    'export function useAppConfig() { return { memory: { config: { userProvider: "local", provider: "local", mem0: { apiKey: "" } }, isReady: true, isLoading: false, isSaving: false, issue: null } } }',
  '@/ipc': `const call=(kind,request)=>Promise.resolve(window.teamUiProof.invoke(kind,request));const listen=(kind,handler)=>window.teamUiProof.subscribe(kind,handler);
    export const rendererIpcAvailable=true;export const resolveDroppedFilePath=()=>'';export const rendererIpc={people:{listPeople:()=>call('people.list'),listPersonSkills:id=>call('people.skills',id),clonePerson:request=>call('people.clone',request),updatePerson:request=>call('people.update',request),deletePerson:request=>call('people.delete',request),listPersonTemplates:()=>call('templates.list'),listImportedPersonTemplates:()=>call('templates.imported'),createPerson:request=>call('people.create',request),onPeopleChanged:handler=>listen('people',handler)},
    settings:{readFeatureInstructions:request=>call('features.read',request),listFeatures:()=>call('features.list'),onFeaturesChanged:handler=>listen('features',handler),listMemoryEntries:request=>call('memory.entries',request)}};`,
}

const capture = async (page, filename) => {
  const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
  if (!directory) return
  await mkdir(directory, { recursive: true })
  await page.screenshot({ animations: 'disabled', path: join(directory, filename) })
}

test('从聊天添加成员可直接绑定原会话，解绑后仍停留在同一会话', { timeout: 40000 }, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/teams/browser/index.html',
      boundaryModules,
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.goto(url + '#chat')
      const button = (name) => page.getByRole('button', { name, exact: true })
      const chat = () => page.evaluate(() => window.teamUiProof.chat())
      await button('绑定人员').click()
      const original = await chat()
      await button('添加成员').click()
      await button('查看测试设备专家的简历').click()
      await button('添加为成员').click()
      assert.equal(await page.getByLabel('姓名', { exact: true }).inputValue(), '江拓')
      await button('创建成员').click()
      await button('新对话').waitFor()
      assert.deepEqual(await chat(), original)
      await button('绑定到当前会话').click()
      await button('选择人员 · 江拓')
        .locator('img[src^="data:image/"]')
        .evaluate((img) => img.decode())
      await button('选择人员 · 江拓').click()
      const { people } = await page.evaluate(() => window.teamUiProof.snapshot())
      assert.deepEqual(await chat(), { id: original.id, personId: people[0].id, count: 1 })
      await button('解除人员绑定').click()
      await button('绑定人员').waitFor()
      assert.deepEqual(await chat(), { id: original.id, personId: null, count: 1 })
      await button('绑定人员').click()
      await button('添加成员').click()
      await page.getByRole('tab', { name: '我的成员', exact: true }).click()
      await button('将江拓绑定到当前会话').click()
      await button('选择人员 · 江拓').waitFor()
      assert.deepEqual(await chat(), { id: original.id, personId: people[0].id, count: 1 })
      assert.equal(await page.evaluate(() => window.teamUiProof.submit('整理当前任务')), true)
      const { calls } = await page.evaluate(() => window.teamUiProof.snapshot())
      assert.deepEqual(
        calls.filter((call) => call.kind === 'chat.send'),
        [{ kind: 'chat.send', request: { sessionId: original.id, personId: people[0].id } }]
      )
      assert.deepEqual(errors, [])
    }
  )
})

test('招募、查看记忆及绑定成员开始会话', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/teams/browser/index.html',
      boundaryModules,
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 1280, height: 820 })
      await page.goto(url)
      await page.getByRole('heading', { name: '还没有成员', exact: true }).waitFor()
      const header = page.locator('main > div > header')
      const title = header.getByRole('heading', { name: '人才中心', exact: true })
      const tabs = header.getByRole('tablist')
      const titleBox = await title.boundingBox()
      const tabsBox = await tabs.boundingBox()
      assert(titleBox && tabsBox && tabsBox.x > titleBox.x)
      assert.equal(await tabs.evaluate((element) => getComputedStyle(element).padding), '0px')
      const membersTab = page.getByRole('tab', { name: '我的成员', exact: true })
      const libraryTab = page.getByRole('tab', { name: '人才库', exact: true })
      const snapshot = () => page.evaluate(() => window.teamUiProof.snapshot())
      const reads = async (kind) =>
        (await snapshot()).calls.filter((call) => call.kind === kind).length
      assert.equal(await reads('templates.list'), 0)

      await capture(page, '我的成员-空状态.png')
      await libraryTab.click()
      await libraryTab.and(page.locator('[aria-selected="true"]')).waitFor()
      const sample = templates[0]
      const openCreation = async () => {
        await page.getByRole('button', { name: `查看${sample.name}的简历`, exact: true }).click()
        const profile = page.getByRole('dialog', { name: sample.name, exact: true })
        await profile.getByRole('button', { name: '添加为成员', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: '创建成员', exact: true })
        await dialog.waitFor()
        return dialog
      }
      const creation = await openCreation()
      const name = creation.getByLabel('姓名', { exact: true })
      assert.equal(await name.inputValue(), sample.suggestedName)
      const imageSource = (parent) => parent.locator('img').getAttribute('src')
      const portrait = await imageSource(creation)
      assert.equal(portrait, sample.portrait)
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

      const first = page.getByRole('dialog', { name: '林澈', exact: true })
      await first.getByText('完成后先总结实现结果。', { exact: true }).waitFor()
      const firstSnapshot = await snapshot()
      assert.equal(firstSnapshot.people.length, 1)
      assert.deepEqual(firstSnapshot.calls.find((call) => call.kind === 'people.create').request, {
        templateId: sample.id,
        name: '林澈',
        extraInstructions: '完成后先总结实现结果。',
        responseStyle: 'detailed',
        capabilities: [...sample.configuration.capabilities, 'sample-feature'],
      })
      assert.equal(await imageSource(first), portrait)
      await first.getByText('简历技能 · 1 项').click()
      await first.getByText('核验资料来源').waitFor()
      await capture(page, '成员档案.png')
      await first.getByRole('button', { name: '资料整理' }).click()
      const info = page.getByRole('dialog', { name: '资料整理', exact: true })
      await info.getByText('对比原始资料。').waitFor()
      await page.keyboard.press('Escape')
      await info.waitFor({ state: 'hidden' })
      assert.equal(await reads('memory.entries'), 0)
      const memoryButton = first.getByRole('button', { name: '查看记忆', exact: true })
      await memoryButton.click()
      const memory = first.getByRole('region', { name: '林澈的记忆', exact: true })
      await memory.getByText('林澈的工作偏好', { exact: true }).waitFor()
      const memoryRead = (await snapshot()).calls.find((call) => call.kind === 'memory.entries')
      assert.equal(memoryRead.request.personId, firstSnapshot.people[0].id)
      assert.equal(await page.getByRole('dialog').count(), 1)
      const backToProfile = first.getByRole('button', { name: '返回档案', exact: true })
      const backToProfileBox = await backToProfile.boundingBox()
      const startConversationBox = await first
        .getByRole('button', { name: '开始对话' })
        .boundingBox()
      assert(
        backToProfileBox && startConversationBox && backToProfileBox.x < startConversationBox.x
      )
      const drawerBox = await first.boundingBox()
      const pagination = memory.getByRole('button', { name: '下一页' }).locator('..')
      const paginationBox = await pagination.boundingBox()
      assert(
        drawerBox &&
          paginationBox &&
          Math.abs(drawerBox.y + drawerBox.height - paginationBox.y - paginationBox.height) < 2
      )
      await capture(page, '成员记忆.png')
      await backToProfile.click()
      await memory.waitFor({ state: 'hidden' })
      await first.getByText('完成后先总结实现结果。', { exact: true }).waitFor()
      assert.equal(await memoryButton.evaluate((button) => document.activeElement === button), true)
      await first.getByRole('button', { name: '返回我的成员', exact: true }).click()
      assert.equal(await membersTab.getAttribute('aria-selected'), 'true')
      const member = page.getByRole('button', { name: '查看林澈', exact: true })
      assert.equal(await imageSource(member), portrait)

      const search = page.getByRole('searchbox', { name: '搜索成员', exact: true })
      const searchBox = await search.boundingBox()
      assert(searchBox && searchBox.width <= 288)
      await page.getByRole('button', { name: '招募', exact: true }).click()
      const second = await openCreation()
      await second.getByLabel('姓名', { exact: true }).fill('江禾')
      await page.evaluate(() => window.teamUiProof.failNextCreate())
      await second.getByRole('button', { name: '创建成员', exact: true }).click()
      await second.getByRole('alert').waitFor()
      assert.equal(await second.getByLabel('姓名', { exact: true }).inputValue(), '江禾')
      await second.getByRole('button', { name: '创建成员', exact: true }).click()
      const secondMember = page.getByRole('dialog', { name: '江禾', exact: true })
      await secondMember.getByRole('heading', { name: '江禾', exact: true }).waitFor()
      const created = (await snapshot()).people
      assert.equal(created.length, 2)
      assert.notEqual(created[0].id, created[1].id)
      assert(!created[1].configuration.instructions.includes('完成后先总结实现结果。'))
      await secondMember.getByRole('button', { name: '返回我的成员', exact: true }).click()

      const memberRows = page
        .getByRole('list', { name: '我的成员', exact: true })
        .getByRole('button', { name: /^查看/ })
      await search.fill('林澈')
      assert.equal(await memberRows.count(), 1)
      const peopleReads = await reads('people.list')
      await libraryTab.click()
      const profileSearch = page.getByRole('searchbox', { name: '搜索人才', exact: true })
      await profileSearch.fill(sample.name)
      await membersTab.click()
      assert.equal(await search.inputValue(), '林澈')
      await search.fill('不存在的成员')
      await page.getByRole('heading', { name: '没有找到相关成员', exact: true }).waitFor()
      await page.getByRole('button', { name: '清除搜索', exact: true }).click()
      assert.equal(await search.inputValue(), '')
      assert.equal(await memberRows.count(), 2)
      await libraryTab.click()
      assert.equal(await profileSearch.inputValue(), sample.name)
      await membersTab.click()
      await page.evaluate(() => window.teamUiProof.disconnectTemplates())
      await libraryTab.click()
      await page.getByRole('alert').waitFor()
      await membersTab.click()
      await page.getByRole('alert').waitFor({ state: 'hidden' })
      assert.equal(await memberRows.count(), 2)
      assert.equal(await reads('people.list'), peopleReads)
      const firstCard = await memberRows.first().boundingBox()
      const secondCard = await memberRows.last().boundingBox()
      assert(firstCard && secondCard && firstCard.y === secondCard.y && firstCard.x < secondCard.x)
      assert(
        firstCard.width <= 320 && secondCard.width <= 320,
        `${firstCard.width}px, ${secondCard.width}px`
      )
      await capture(page, '我的成员.png')

      await page.setViewportSize({ width: 390, height: 844 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await page.getByRole('button', { name: '查看江禾', exact: true }).click()
      await secondMember.getByRole('button', { name: '复制为新成员' }).click()
      const copy = page.getByRole('dialog', { name: '复制为新成员', exact: true })
      await copy.getByLabel('姓名', { exact: true }).fill('新成员')
      await copy.getByText('个性化设置', { exact: true }).click()
      await copy.getByRole('searchbox').fill('归档研究')
      await copy.getByRole('checkbox', { name: '资料整理' }).check()
      await capture(page, '复制成员.png')
      await copy.getByRole('button', { name: '创建成员' }).click()
      const copied = page.getByRole('dialog', { name: '新成员', exact: true })
      await copied.getByRole('button', { name: '资料整理' }).waitFor()
      assert.equal(
        (await snapshot()).calls.find((call) => call.kind === 'people.clone').request
          .sourcePersonId,
        created[1].id
      )
      await copied.getByRole('button', { name: '返回我的成员' }).click()
      await search.fill('归档研究')
      assert.equal(await memberRows.count(), 2)
      await search.fill('')
      await page.getByRole('button', { name: '与江禾对话', exact: true }).click()
      await page.getByRole('button', { name: '选择人员 · 江禾' }).waitFor()
      const finalState = await snapshot()
      const chat = await page.evaluate(() => window.teamUiProof.chat())
      assert.equal(chat.count, 1)
      assert.equal(chat.personId, created[1].id)
      assert.deepEqual(finalState.unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})

test('成员按加入时间、姓名和专长排序，支持按标签查找', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/teams/browser/index.html',
      boundaryModules,
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 1280, height: 820 })
      await page.goto(url)
      await page.getByRole('heading', { name: '还没有成员' }).waitFor()
      const sample = [0, 1, 3, 7, 9, 12].map((index, i) => ({
        templateId: templates[index].id,
        name: ['林澈', '许诺', '沈安', '江禾', '陆遥', '苏棠'][i],
        responseStyle: 'concise',
        capabilities: templates[index].configuration.capabilities,
      }))
      await page.evaluate((requests) => {
        for (const request of requests) window.teamUiProof.invoke('people.create', request)
      }, sample)
      const members = page
        .getByRole('list', { name: '我的成员' })
        .getByRole('button', { name: /^查看/ })
      await members.nth(5).waitFor()
      const sort = page.getByRole('combobox', { name: '成员排序' })
      await sort.click()
      await page.getByRole('option', { name: '按姓名' }).click()
      assert.deepEqual(
        await members.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))),
        sample
          .map((item) => item.name)
          .sort((a, b) => a.localeCompare(b, 'zh-CN'))
          .map((name) => '查看' + name)
      )
      const directory = process.env.VELAROS_TEST_SCREENSHOT_DIR
      if (directory) {
        await mkdir(directory, { recursive: true })
        await page.screenshot({ path: join(directory, '成员管理.png') })
      }
      await sort.click()
      await page.getByRole('option', { name: '按专长' }).click()
      const specialty = sample
        .map((item) => templates.find((t) => t.id === item.templateId).name)
        .sort((a, b) => a.localeCompare(b, 'zh-CN'))
      await members.first().getByText(specialty[0], { exact: true }).waitFor()
      await page.getByRole('searchbox', { name: '搜索成员' }).fill('任务拆解')
      assert.equal(await members.count(), 1)
      assert.deepEqual(errors, [])
    }
  )
})

test('原地编辑成员，检查并发更新、取消及确认删除', { timeout: 45000 }, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/teams/browser/index.html',
      boundaryModules,
      plugins: [tailwindcss()],
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 1280, height: 820 })
      await page.goto(url)
      await page.getByRole('heading', { name: '还没有成员' }).waitFor()
      const snapshot = () => page.evaluate(() => window.teamUiProof.snapshot())
      await page.evaluate((request) => window.teamUiProof.invoke('people.create', request), {
        templateId: templates[0].id,
        name: '林澈',
        responseStyle: 'concise',
        extraInstructions: '之前的要求',
        capabilities: ['sample-feature', 'old-feature'],
      })
      const [original] = (await snapshot()).people
      const button = (name) => page.getByRole('button', { name, exact: true })
      await button('查看林澈').click()
      await button('编辑成员').click()
      const edit = page.getByRole('dialog', { name: '编辑成员', exact: true })
      const instructions = edit.getByLabel('工作要求', { exact: true })
      assert.equal(await instructions.inputValue(), original.configuration.instructions)
      await edit.getByLabel('姓名', { exact: true }).fill('许诺')
      await instructions.fill('  ')
      const save = edit.getByRole('button', { name: '保存', exact: true })
      assert.equal(await save.isDisabled(), true)
      const next = '先核对资料来源，再按优先级整理结论。'
      await instructions.fill(next)
      await edit.getByRole('combobox', { name: '表达方式' }).click()
      await page.getByRole('option', { name: '详细说明' }).click()
      await edit.getByRole('checkbox', { name: /old-feature/ }).uncheck()
      const installed = edit.getByRole('checkbox', { name: '资料整理' })
      assert(await installed.isChecked())
      await capture(page, '编辑成员.png')
      await page.setViewportSize({ width: 390, height: 700 })
      assert(await edit.evaluate((node) => node.scrollWidth <= node.clientWidth))
      await installed.uncheck()
      await save.click()
      const profile = page.getByRole('dialog', { name: '许诺', exact: true })
      await profile.getByText(next, { exact: true }).waitFor()
      await profile.getByText('按任务选择能力').waitFor()
      const saved = await snapshot()
      assert.equal(saved.people.length, 1)
      assert.equal(saved.people[0].id, original.id)
      assert.deepEqual(saved.people[0].configuration, {
        instructions: next,
        preferences: { language: 'auto', responseStyle: 'detailed' },
        capabilities: [],
      })
      assert.equal(
        saved.calls.some(({ kind }) => kind === 'people.clone'),
        false
      )
      await button('编辑成员').click()
      assert.equal(await instructions.inputValue(), next)
      await instructions.fill('草稿')
      const latest = {
        ...saved.calls.find(({ kind }) => kind === 'people.update').request,
        expectedRevision: 1,
        instructions: '其他窗口的新要求',
      }
      await page.evaluate((request) => window.teamUiProof.invoke('people.update', request), latest)
      await save.click()
      await edit.getByRole('alert').waitFor()
      assert.equal(await instructions.inputValue(), '草稿')
      await edit.getByRole('button', { name: '取消' }).click()
      await profile.getByText(latest.instructions).waitFor()
      await profile.getByRole('button', { name: '删除成员' }).click()
      const removal = page.getByRole('dialog', { name: '删除成员', exact: true })
      await removal.getByText(/许诺.*自动解绑.*聊天记录全部保留/).waitFor()
      await removal.getByRole('button', { name: '取消' }).click()
      assert.equal(
        (await snapshot()).calls.some(({ kind }) => kind === 'people.delete'),
        false
      )
      await profile.getByRole('button', { name: '删除成员' }).click()
      await removal.waitFor()
      assert(await removal.evaluate((node) => node.scrollWidth <= node.clientWidth))
      await page.setViewportSize({ width: 1280, height: 820 })
      await capture(page, '删除成员.png')
      await removal.getByRole('button', { name: '删除成员' }).click()
      await page.getByRole('heading', { name: '还没有成员' }).waitFor()
      const final = await snapshot()
      assert.deepEqual(final.people, [])
      assert.deepEqual(final.calls.find(({ kind }) => kind === 'people.delete').request, {
        personId: original.id,
        expectedRevision: 2,
      })
      assert.deepEqual(final.unhandled, [])
      assert.deepEqual(errors, [])
    }
  )
})
