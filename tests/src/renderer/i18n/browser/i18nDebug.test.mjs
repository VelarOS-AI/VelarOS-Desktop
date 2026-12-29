// 用途：真实 Provider 切换显示调试键时，本地化端口同步更新且业务文本不受污染。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/i18n/browser/index.html'
const boundaryModules = {
  '@/hooks/app/provider/appConfigContexts': `
    import { useContext } from 'react'
    export function useRendererPreferences() {
      return useContext(window.i18nDebugFixture.preferenceContext)
    }
  `,
  '@/runtime/conversation/desktopConversationActionPort':
    'export const desktopConversationActionPort = {}',
  '@/runtime/conversation/desktopConversationBlockHooks':
    'export const desktopConversationBlockHooks = {}',
  '@/runtime/conversation/desktopConversationRenderSlots':
    'export const desktopConversationRenderSlots = {}',
}

test('display key toggles update real localization ports without changing business text or other providers', {
  timeout: 90000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => window.i18nDebugFixture?.ready)
    const readTrees = () =>
      page.evaluate(() =>
        Object.fromEntries(
          Array.from(document.querySelectorAll('[data-tree]'), (tree) => [
            tree.dataset.tree,
            Object.fromEntries(
              Array.from(tree.querySelectorAll('[data-copy]'), (copy) => [
                copy.dataset.copy,
                copy.textContent,
              ])
            ),
          ])
        )
      )
    const updatePreferences = (patch) =>
      page.evaluate((patch) => window.i18nDebugFixture.updatePreferences('main', patch), patch)

    const executionDebug = (owner) =>
      page.locator(`[data-tree="${owner}"]`).getAttribute('data-execution-debug')
    assert.equal(await executionDebug('main'), 'true')
    assert.equal(await executionDebug('static'), 'false')
    const initial = await readTrees()
    for (const tree of Object.values(initial)) {
      assert.ok(tree.desktop)
      assert.notEqual(tree.desktop, 'common.today')
      assert.ok(tree.parameter.includes('13'))
      assert.notEqual(tree.conversation, 'status.phaseExecuting')
    }
    const business = await page.evaluate(() => window.i18nDebugFixture.businessText())
    assert.ok(business.serializedText.join('\n').includes('memo.txt'))
    assert.ok(business.serializedText.join('\n').includes('Read the note'))
    assert.ok(business.pureText && business.lookup && business.error)
    assert.notEqual(business.pureText, 'composer.attachmentsLabel')
    assert.notEqual(business.error, 'errors.storage.payloadUnavailable')

    // 仅打开显示选项不越过当前 debugFeaturesEnabled 开关。
    await updatePreferences({ debugFeaturesEnabled: false, showTranslationKeys: true })
    assert.equal(await executionDebug('main'), 'false')
    assert.equal(await executionDebug('independent'), 'true')
    assert.deepEqual(await readTrees(), initial)

    await updatePreferences({ debugFeaturesEnabled: true })
    assert.equal(await executionDebug('main'), 'true')
    const debugging = await readTrees()
    assert.deepEqual(debugging.main, {
      desktop: 'common.today',
      primitive: 'common.today',
      parameter: 'common.hourOption',
      conversation: 'status.phaseExecuting',
    })
    assert.deepEqual(await page.evaluate(() => window.i18nDebugFixture.businessText()), business)
    assert.equal(business.serializedText.join('\n').includes('composer.'), false)

    // 子组件真实重渲染，确保另一个树和 Static Provider 没有偷读模块全局状态。
    await page.evaluate(() => {
      window.i18nDebugFixture.refreshTree('independent')
      window.i18nDebugFixture.refreshTree('static')
    })
    const isolated = await readTrees()
    assert.deepEqual(isolated.independent, initial.independent)
    assert.deepEqual(isolated.static, initial.static)
    assert.deepEqual(isolated.main, debugging.main)

    await updatePreferences({ showTranslationKeys: false })
    assert.deepEqual(await readTrees(), initial)

    // 保留实际 setLocale 端口，切语言后各层使用同一个当前 locale。
    await page.evaluate(() => window.i18nDebugFixture.setLocale('main', 'zh-CN'))
    const chinese = await readTrees()
    assert.deepEqual(chinese.main, initial.static)
    assert.deepEqual(chinese.independent, initial.independent)
    await page.evaluate(() => window.i18nDebugFixture.setLocale('main', 'en-US'))
    assert.deepEqual(await readTrees(), initial)
    assert.deepEqual(errors, [])
  })
})
