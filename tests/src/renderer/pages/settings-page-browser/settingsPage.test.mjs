import assert from 'node:assert/strict'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

test('settings switches navigation with the available pane width and preserves the active form', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/pages/settings-page-browser/index.html',
      plugins: [tailwindcss()],
      boundaryModules: {
        '@/ipc': `import { createFeatureCatalog } from '/tests/src/renderer/fixtures/featureCatalog.js'
export const rendererIpc = {settings: window.settingsCatalog = createFeatureCatalog(location.search.includes('disabled') ? [] : ['memory'])}`,
        '@/components/settings/ModelSettingsSection': `import { createElement } from 'react';
          import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings';
          export const ModelSettingsSection = ({providerCardRef}) => createElement(SettingsCard, {ref: providerCardRef}, createElement(SettingsRow, {title: 'API Key', control: 'md'}, createElement('input')))`,
        '@/components/settings/sections/PermissionsSettingsSection':
          'export const PermissionsSettingsSection = () => null',
        '@/components/settings/sections/PreferencesSettingsSection':
          'export const PreferencesSettingsSection = () => null',
        '@/features/browser/BrowserPreferencesSettingsSection':
          'export const BrowserPreferencesSettingsSection = () => null',
        '@/features/features/FeatureSettingsSection':
          'export const FeatureSettingsSection = () => null',
        '@/features/memory/MemorySettingsSection': `window.memoryImports = (window.memoryImports ?? 0) + 1; export function MemorySettingsSection() { return 'Memory section' }`,
        '@/components/shell/RenderErrorBoundary':
          'export const renderErrorSelfHealPort = {}; export const RenderErrorBoundary = ({children}) => children',
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(`${url}?focus=provider`)
      const navigation = page.getByRole('tablist', { name: '设置' })
      const tab = (name) => navigation.getByRole('tab', { name, exact: true })
      const model = page.getByRole('tabpanel', { name: '模型' })
      const field = model.getByRole('textbox')
      const heading = page.getByRole('heading', { name: '设置', exact: true })
      await page.locator('header').getByText('调整桌面偏好，管理权限、模型、记忆和插件。').waitFor()
      const collapse = page.getByRole('button', { name: '收起分类' })
      const expand = page.getByRole('button', { name: '展开分类' })
      assert.equal(await expand.getAttribute('aria-expanded'), 'false')
      assert.equal(await navigation.locator('[role="tab"] span:visible').count(), 0)
      const icon = tab('模型').locator('svg')
      const collapsedIconX = (await icon.boundingBox()).x
      const toggleRail = async (button) => {
        await model.evaluate((panel) => {
          const layout = panel.parentElement
          layout.addEventListener('transitionend', function onEnd(event) {
            if (event.target !== layout || event.propertyName !== 'grid-template-columns') return
            layout.removeEventListener('transitionend', onEnd)
            panel.dataset.transitionDone = 'true'
          })
          delete panel.dataset.transitionDone
        })
        await button.click()
        await page.locator('[role="tabpanel"][data-transition-done]').waitFor({ timeout: 3000 })
        assert(Math.abs((await icon.boundingBox()).x - collapsedIconX) < 1)
      }
      await toggleRail(expand)
      const expandedContentWidth = (await model.boundingBox()).width
      await field.fill('draft')
      await toggleRail(collapse)
      assert.equal(await expand.getAttribute('aria-expanded'), 'false')
      assert((await model.boundingBox()).width > expandedContentWidth + 60)
      assert.equal(await tab('模型').getAttribute('title'), '模型')
      assert.equal(await field.inputValue(), 'draft')
      await field.focus()

      for (const [width, orientation] of [
        [940, 'vertical'],
        [450, 'horizontal'],
        [360, 'horizontal'],
        [450, 'horizontal'],
        [940, 'vertical'],
      ]) {
        await page.setViewportSize({ width: width + 40, height: 720 })
        await page.locator('#root').evaluate((root, width) => {
          root.style.width = `${width}px`
        }, width)
        await page.locator(`[role=tablist][aria-orientation=${orientation}]`).waitFor()
        const nav = await navigation.boundingBox()
        const content = await model.boundingBox()
        assert.equal(await navigation.locator('[role="tab"] svg').count(), 5)
        if (orientation === 'horizontal') {
          assert.equal(await expand.count(), 0)
          assert.equal(await collapse.count(), 0)
          const labels = tab('模型').locator('span')
          await labels.waitFor({ state: width === 360 ? 'hidden' : 'visible' })
          assert.equal(
            await navigation.locator('[role="tab"] span:visible').count(),
            width === 360 ? 0 : 5
          )
          assert.equal(await tab('模型').getAttribute('title'), '模型')
          assert(await navigation.evaluate((list) => list.scrollWidth <= list.clientWidth))
          const title = await heading.boundingBox()
          assert(nav.x >= title.x + title.width)
          assert(Math.abs(nav.y + nav.height / 2 - title.y - title.height / 2) <= 1)
          assert(nav.x + nav.width <= width)
          assert(content.y >= nav.y + nav.height)
          assert(content.width > width * 0.85)
        } else {
          assert.equal(await expand.getAttribute('aria-expanded'), 'false')
          assert(content.x >= nav.x + nav.width)
        }
        const label = await model.getByText('API Key').boundingBox()
        const input = await field.boundingBox()
        assert(input.x >= label.x + label.width && input.y < label.y + label.height)
        assert(input.x + input.width <= content.x + content.width)
        assert.equal(await field.inputValue(), 'draft')
        assert(await field.evaluate((element) => document.activeElement === element))
        assert.equal(await page.locator('[data-tour-id="settings-tab-model"]').count(), 1)
        assert.equal(await page.getByRole('tabpanel').count(), 1)
        await tab('模型').focus()
        const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
        await page.keyboard.press(next)
        await page.getByRole('tabpanel', { name: '记忆' }).waitFor()
        if (orientation === 'horizontal') {
          await page.keyboard.press('End')
          await page.getByRole('tabpanel', { name: '插件' }).waitFor()
          const last = await tab('插件').boundingBox()
          assert(last.x + last.width <= nav.x + nav.width + 1)
        }
        await tab('模型').click()
        await field.fill('draft')
      }
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expand.focus()
      await expand.press('Enter')
      assert.equal(
        await model.evaluate((panel) => getComputedStyle(panel.parentElement).transitionDuration),
        '0s'
      )
      assert.equal(await collapse.getAttribute('aria-expanded'), 'true')
      assert.equal(await tab('模型').innerText(), '模型')
      assert.equal(await field.inputValue(), 'draft')
      await page.goto(`${url}?tab=memory&disabled`)
      await tab('插件').waitFor()
      assert.equal(await tab('记忆').count(), 0)
      assert.equal(await page.evaluate(() => window.memoryImports ?? 0), 0)
      const publish = (enabled) =>
        page.evaluate(
          (enabled) =>
            window.settingsCatalog.publish([{ id: 'memory', installed: true, enabled }], {
              kind: 'activation',
              id: 'memory',
              enabled,
            }),
          enabled
        )
      await publish(true)
      await tab('记忆').waitFor()
      assert.equal(await page.evaluate(() => window.memoryImports ?? 0), 0)
      await tab('记忆').click()
      await page.getByText('Memory section').waitFor()
      await publish(false)
      await tab('记忆').waitFor({ state: 'detached' })
      assert.equal(await page.getByText('Memory section').count(), 0)
      await page.goto(`${url}?tab=memory`)
      await page.getByText('Memory section').waitFor()
      assert.deepEqual(errors, [])
    }
  )
})
