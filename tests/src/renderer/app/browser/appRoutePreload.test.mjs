// 用途：真实 App 预载失败留痕，路由 lazy 仍交付原错误，不产生第二条未处理拒绝。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/app/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpcAvailable = true
    export const rendererHostPlatform = 'other'
    export function resolveDroppedFilePath() { throw new Error('Unexpected fixture file IO') }
    export const rendererIpc = { app: { reloadWindowIgnoringCache: async () => {} } }`,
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

test(
  'App observes its speculative route failure while lazy rendering retains the original error',
  { timeout: 60_000 },
  async () => {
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
  }
)
