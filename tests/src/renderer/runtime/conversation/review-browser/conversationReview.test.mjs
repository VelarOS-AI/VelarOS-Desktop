// 用途：验证真实卡片和建议 Hook 同时收到迟到的结果时，仍让用户编辑下一步。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/conversation/review-browser/index.html'
const boundaryModules = {
  '@/ipc': 'export const rendererIpc={get chat(){return window.chat}}',
  '@/i18n/core/I18nContext': 'export const useI18n=()=>({t:key=>key})',
  '@/hooks/app/provider/AppConfigProvider':
    'export const useAppConfig=()=>({modelProvider:{isReady:true,auxiliaryModel:{enabled:true,nextSuggestions:true,provider:"openai",model:"model"}}})',
  '@/features/features/featureAvailability':
    'export const DesktopFeatureIds={}; export const hasEnabledFeature=()=>false',
  '@/features/features/useFeatureCatalog': 'export const useFeatureCatalog=()=>({features:[]})',
  '@/hooks/chat/config/useChatConfig': 'export const useChatConfig=()=>({config:{}})',
  '@/hooks/chat/runtime/models/chatStore': 'export const useChatStore=()=>true',
  '@/utils/model/modelOptions.utils':
    'export const resolveEffectiveProviderModelSelection=()=>null',
}
test('late cards attach to their original reply; stale suggestions cannot touch an edited composer', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.finishSuggestions)
    const draft = page.locator('textarea')
    await draft.fill('正在输入')
    await page.evaluate(() => {
      window.cards = [
        {
          inputId: 'one',
          items: [
            { id: 'm', kind: 'memory', scope: 'user', statement: 'weekly preference' },
            {
              id: 's',
              kind: 'skill',
              name: '检查订单',
              saved: false,
              detail: 'Skill title\nFull skill',
            },
          ],
        },
      ]
      window.changed({ sessionId: 'chat' })
      window.finishSuggestions()
    })
    const first = page.locator('#answer')
    await first.locator('summary').first().click()
    assert.equal(await first.getByText('chat.reviewUser', { exact: false }).isVisible(), true)
    assert.equal(await first.locator('pre').isVisible(), true)
    assert.equal(await first.locator('pre').innerText(), 'Skill title\nFull skill')
    assert.equal(await page.locator('#latest').innerText(), '')
    assert.equal(await draft.inputValue(), '正在输入')
    await draft.fill('')
    await first.getByText('chat.reviewUndo').click()
    await first.getByText('chat.reviewApprove').click()
    assert.deepEqual(await page.evaluate(() => window.answers), [
      { sessionId: 'chat', inputId: 'one', id: 'm', action: 'undo' },
      { sessionId: 'chat', inputId: 'one', id: 's', action: 'approve' },
    ])
    assert.equal(await page.locator('output').innerText(), '')
    assert.equal(await page.evaluate(() => window.requests.length), 1)
    await page.evaluate(() => {
      const skill = window.cards[0].items[1]
      window.cards = [{ inputId: 'one', items: [{ ...skill, saved: true }] }]
      window.changed({ sessionId: 'chat' })
    })
    const saved = first.getByText('chat.reviewSkillSaved · 检查订单')
    await saved.waitFor()
    assert.equal(await first.locator('pre').isVisible(), false)
    await saved.click()
    assert.equal(await first.locator('pre').isVisible(), true)
    assert.equal(await first.getByRole('button').count(), 0)
    assert.equal(await page.locator('#latest').innerText(), '')
    assert.deepEqual(errors, [])
  })
})
