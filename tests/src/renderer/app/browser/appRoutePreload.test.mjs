// 用途：真实 App 预载失败留痕，路由 lazy 仍交付原错误，不产生第二条未处理拒绝。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/app/browser/index.html'
const boundaryModules = {
  '@/ipc': `import { createFeatureCatalog } from '/tests/src/renderer/fixtures/featureCatalog.js'
export const rendererIpcAvailable = true
    export const rendererHostPlatform = 'other'
    export function resolveDroppedFilePath() { throw new Error('Unexpected fixture file IO') }
    export const rendererIpc = { settings: createFeatureCatalog(), app: { reloadWindowIgnoringCache: async () => {} } }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key, locale: 'en-US' } }`,
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return {} }`,
  './contexts/GlobalMessageContext': `export function GlobalMessageProvider({children}) { return children }
    export function useGlobalMessage() { return { error() {} } }`,
  './hooks/chat/runtime/hooks/useChat': `export function ChatProvider({children}) { return children }
    export function useChatAppShell() { return { session: {
      currentSessionId: 'fixture', currentSessionResourceView: 'files', hasConversation: false,
      hasStartedChatSession: false, conversationVersion: 0,
    } } }`,
  '@/hooks/chat/runtime/models/chatStore': `export function useChatStore(selector) { return selector({}) }
    export function getDisplayedChatSession() { return { personId: null } }`,
  './hooks/app/navigation/useLayout': `export function useLayout() { return { sidebarCollapsed: false, toggleSidebar() {} } }`,
  './features/chat/hooks/useChatConversationPaneLazyLoad': `export function scheduleChatConversationPanePreload() {
    window.appRoutePreloadProof.scheduled += 1; return () => {}
  }`,
  ...Object.fromEntries(
    [
      ['@/components/settings/ProductAnalyticsNoticeDialog', 'ProductAnalyticsNoticeDialog'],
      ['@/components/shell/Sidebar', 'Sidebar'],
      ['@/components/shell/TopBar', 'TopBar'],
      ['./features/onboarding/components/DynamicGuideHost', 'DynamicGuideHost'],
      ['./features/onboarding/components/TourHost', 'TourHost'],
      ['./runtime/account/SessionInvalidationNotice', 'SessionInvalidationNotice'],
      ['./runtime/config/AppConfigErrorNotice', 'AppConfigErrorNotice'],
    ].map(([path, name]) => [path, `export function ${name}() { return null }`])
  ),
}

test('App observes its speculative route failure while lazy rendering retains the original error', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    const release = Promise.withResolvers()
    try {
      await page.route(/\/src\/renderer\/src\/pages\/ChatPage\.tsx(?:\?|$)/u, async (route) => {
        await release.promise
        await route.fulfill({
          contentType: 'application/javascript',
          body: `throw new Error('App route import fixture rejected'); export default function ChatPage() { return null }`,
        })
      })
      await page.goto(`${url}#/chat`)
      await page.waitForFunction(() => !!window.appRoutePreloadProof)
      await page.evaluate(() => window.appRoutePreloadProof.mount())
      await page.waitForFunction(() => window.appRoutePreloadProof.scheduled === 1)
      release.resolve()
      await page
        .getByRole('alert')
        .filter({ hasText: 'App route import fixture rejected' })
        .waitFor()
      await page.waitForFunction(() => window.appRoutePreloadProof.warnings.length === 1)
      const proof = await page.evaluate(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
        const { warnings, caught, unhandled } = window.appRoutePreloadProof
        return { warnings, caught, unhandled }
      })
      assert.deepEqual(proof.warnings, [
        {
          message: '聊天页面预加载失败',
          args: ['Error: App route import fixture rejected'],
        },
      ])
      assert.deepEqual(proof.caught, ['App route import fixture rejected'])
      assert.deepEqual(proof.unhandled, [])
      assert.deepEqual(errors, [])
    } finally {
      release.resolve()
    }
  })
})

test('Feature routes gate real task reads and mount only the selected installation frame', {
  timeout: 60000,
}, async () => {
  const modules = {
    ...boundaryModules,
    '@/ipc': `import {createFeatureCatalog} from '/tests/src/renderer/fixtures/featureCatalog.js'
      const catalog = createFeatureCatalog(); let reads = 0, watching = 0
      export const rendererIpcAvailable = true, rendererHostPlatform = 'other'
      export const resolveDroppedFilePath = () => ''
      export const rendererIpc = {settings: catalog, scheduledTasks: {list: async () => {reads++; return {ok:true, data:{tasks:[], runs:[]}}}, onChanged: () => {watching++; return () => {watching--}}}}
      window.routeFeatures = {catalog, counts: () => [reads,watching]}`,
    '@/components/settings/sections/PreferencesSettingsSection':
      'export const PreferencesSettingsSection = () => null',
    '@/features/browser/BrowserPreferencesSettingsSection':
      'export const BrowserPreferencesSettingsSection = () => null',
    '@/components/settings/ModelSettingsSection': 'export const ModelSettingsSection = () => null',
    '@/components/settings/sections/PermissionsSettingsSection':
      'export const PermissionsSettingsSection = () => null',
    '@/features/features/FeatureSettingsSection':
      'export const FeatureSettingsSection = () => null',
    '@/components/shell/Sidebar': `import {createElement} from 'react'; import {SidebarNavigation} from '@/components/shell/sidebar/SidebarNavigation';
      export const Sidebar = ({control,registry}) => createElement(SidebarNavigation, {control:{...control, pages:registry.NavigationPages}})`,
    './hooks/app/navigation/useLayout': `export function useLayout(){return {sidebarCollapsed:false,dismissSidebar(){},toggleSidebar(){}}}`,
  }
  await withRendererBrowser(
    { fixturePath, boundaryModules: modules },
    async ({ page, url, errors }) => {
      const chunks = []
      page.on('request', (request) => {
        if (request.url().includes('/pages/TasksPage.tsx')) chunks.push(request.url())
      })
      await page.route(/\/pages\/ChatPage\.tsx(?:\?|$)/u, (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'export default function ChatPage(){return "Chat"}',
        })
      )
      await page.route(/\/pages\/TeamsPage\.tsx(?:\?|$)/u, (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'export default function TeamsPage(){return "People directory"}',
        })
      )
      await page.goto(`${url}#/tasks`)
      await page.waitForFunction(() => !!window.appRoutePreloadProof)
      await page.evaluate(() => window.appRoutePreloadProof.mount())
      await page.waitForFunction(() => location.hash === '#/chat')
      assert.deepEqual(await page.evaluate(() => window.routeFeatures.counts()), [0, 0])
      assert.equal(chunks.length, 0)
      const generation = '00000000-0000-4000-8000-000000000001'
      const otherGeneration = '00000000-0000-4000-8000-000000000002'
      const tasks = { id: 'scheduled-tasks', installed: true, enabled: true }
      const external = (id, label, generation) => ({
        id,
        installed: true,
        enabled: true,
        delivery: 'external',
        generation,
        contributes: {
          pages: [
            {
              id: 'report',
              label,
              slot: 'sidebar',
              view: 'ui/周 报.html',
              when: 'dependency.scheduled-tasks.enabled',
            },
          ],
        },
      })
      const first = external('@pkg/a', 'Report A', generation)
      const second = external('b', 'Report B', otherGeneration)
      const publish = (features, change) =>
        page.evaluate(
          ([features, change]) => window.routeFeatures.catalog.publish(features, change),
          [features, change]
        )
      const people = { id: 'people', installed: true, enabled: true }
      const teamsMenu = page.locator('[data-tour-id="sidebar-nav-teams"]')
      const tasksMenu = page.locator('[data-tour-id="sidebar-nav-tasks"]')
      assert.equal(await tasksMenu.count(), 0)
      assert.equal(await teamsMenu.count(), 0)
      await publish([people], { kind: 'activation', id: people.id, enabled: true })
      await teamsMenu.click()
      await page.getByText('People directory', { exact: true }).waitFor()
      await publish([{ ...people, enabled: false }], {
        kind: 'activation',
        id: people.id,
        enabled: false,
      })
      await page.waitForFunction(() => location.hash === '#/chat')
      await teamsMenu.waitFor({ state: 'detached' })
      assert.equal(await page.getByText('People directory', { exact: true }).count(), 0)
      await publish([second, first, tasks], { kind: 'activation', id: tasks.id, enabled: true })
      const menu = (name) => page.getByRole('button', { name, exact: true })
      await menu('Report A').waitFor()
      assert.deepEqual(chunks, [])
      assert.equal(await page.locator('iframe').count(), 0)
      await tasksMenu.click()
      await page.waitForFunction(() => window.routeFeatures.counts().join() === '1,1')
      assert.ok(chunks.length)
      await publish([second, first, { ...tasks, enabled: false }], {
        kind: 'activation',
        id: tasks.id,
        enabled: false,
      })
      await page.waitForFunction(
        () => location.hash === '#/chat' && window.routeFeatures.counts()[1] === 0
      )
      await tasksMenu.waitFor({ state: 'detached' })
      assert.equal(await menu('Report A').count(), 0)
      await publish([tasks, first, second], { kind: 'activation', id: tasks.id, enabled: true })
      await menu('Report A').click()
      const frame = page.locator('iframe[title="Report A"]')
      await frame.waitFor({ state: 'attached' })
      assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts')
      assert.equal(
        await frame.getAttribute('src'),
        `velaros-feature://${generation}/ui/${encodeURIComponent('周 报.html')}`
      )
      const oldPath = await page.evaluate(() => location.hash)
      assert.equal(oldPath, `#/features/%40pkg%2Fa/report/${generation}`)
      await publish(
        [tasks, second, { ...first, generation: '00000000-0000-4000-8000-000000000003' }],
        { kind: 'installed', id: first.id, generation: '00000000-0000-4000-8000-000000000003' }
      )
      await page.waitForFunction(() => location.hash === '#/chat')
      assert.equal(await frame.count(), 0)
      await menu('Report B').click()
      assert.equal(await page.locator('iframe').getAttribute('title'), 'Report B')
      await publish([tasks, first], { kind: 'removed', id: second.id })
      await page.waitForFunction(() => location.hash === '#/chat')
      await page.evaluate((hash) => {
        location.hash = hash.replace(/1$/, '9')
      }, oldPath)
      await page.waitForFunction(() => location.hash === '#/chat')
      const settings = {
        ...first,
        contributes: {
          pages: [{ ...first.contributes.pages[0], slot: 'settings', label: 'Report preferences' }],
        },
      }
      await publish([tasks, settings], { kind: 'activation', id: tasks.id, enabled: true })
      assert.equal(await menu('Report preferences').count(), 0)
      await page.locator('[data-tour-id="sidebar-nav-settings"]').click()
      const settingsTab = page.getByRole('tab', { name: 'Report preferences', exact: true })
      await settingsTab.click()
      const settingsFrame = page.locator('iframe[title="Report preferences"]')
      await settingsFrame.waitFor({ state: 'attached' })
      assert.equal(await settingsFrame.getAttribute('sandbox'), 'allow-scripts')
      assert.equal(
        await page.evaluate(() => location.hash),
        `#/settings/features/%40pkg%2Fa/report/${generation}`
      )
      await page.getByRole('tab', { name: 'settings.tabModel' }).click()
      await settingsFrame.waitFor({ state: 'detached' })
      await settingsTab.click()
      // Main projects out a contribution whose optional dependency no longer satisfies its version range.
      await publish([tasks, { ...settings, contributes: { pages: [] } }], {
        kind: 'installed',
        id: tasks.id,
        generation: otherGeneration,
      })
      await settingsTab.waitFor({ state: 'detached' })
      await page.waitForFunction(() => location.hash === '#/settings?tab=features')
      assert.equal(await settingsFrame.count(), 0)
      assert.deepEqual(errors, [])
    }
  )
})
