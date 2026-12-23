import assert from 'node:assert/strict'
import { test } from 'node:test'
import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

test('settings switches navigation with the available pane width and preserves the active form', async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/pages/settings-page-browser/index.html',
      plugins: [tailwindcss()],
      boundaryModules: {
        '@/components/settings/ModelSettingsSection': `import { createElement } from 'react';
          export const ModelSettingsSection = ({providerCardRef}) => createElement('div', {ref: providerCardRef}, createElement('input'))`,
        '@/components/settings/sections/PermissionsSettingsSection':
          'export const PermissionsSettingsSection = () => null',
        '@/components/settings/sections/PreferencesSettingsSection':
          'export const PreferencesSettingsSection = () => null',
        '@/features/browser/BrowserPreferencesSettingsSection':
          'export const BrowserPreferencesSettingsSection = () => null',
        '@/features/features/FeatureSettingsSection':
          'export const FeatureSettingsSection = () => null',
        '@/features/memory/MemorySettingsSection':
          'export const MemorySettingsSection = () => null',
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
      await field.fill('draft')
      const viewport = page.viewportSize()

      for (const [width, orientation] of [
        [940, 'vertical'],
        [360, 'horizontal'],
        [940, 'vertical'],
      ]) {
        await page.locator('#root').evaluate((root, width) => {
          root.style.width = `${width}px`
        }, width)
        await page.locator(`[role=tablist][aria-orientation=${orientation}]`).waitFor()
        const nav = await navigation.boundingBox()
        const content = await model.boundingBox()
        if (orientation === 'horizontal') {
          assert(content.y >= nav.y + nav.height)
          assert(content.width > width * 0.85)
        } else {
          assert(content.x >= nav.x + nav.width)
          assert.equal(content.y, nav.y)
        }
        assert.deepEqual(page.viewportSize(), viewport)
        assert.equal(await field.inputValue(), 'draft')
        assert(await field.evaluate((element) => document.activeElement === element))
        assert.equal(await page.locator('[data-tour-id="settings-tab-model"]').count(), 1)
        assert.equal(await page.getByRole('tabpanel').count(), 1)
        await tab('模型').focus()
        const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
        await page.keyboard.press(next)
        await page.getByRole('tabpanel', { name: '记忆' }).waitFor()
        await tab('模型').click()
        await field.fill('draft')
      }
      assert.deepEqual(errors, [])
    }
  )
})
