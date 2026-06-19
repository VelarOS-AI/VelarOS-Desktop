/**
 * @test-meta
 * title: 系统浏览器服务外部窗口
 * summary: 主进程 · 系统浏览器服务：外部 CDP 浏览器窗口启动入口。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemBrowserService } from '../../../../main/system/service/SystemBrowserService'

test('SystemBrowserService launches an external browser page from the active browser context', async () => {
  const calls: unknown[] = []
  const browserContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const service = new SystemBrowserService(
    {} as any,
    {
      getBrowserSiteContext: () => browserContext,
    } as any,
    {
      launchExternalBrowserPage: async (
        sessionId: string,
        context: typeof browserContext,
        options: unknown
      ) => {
        calls.push({ sessionId, context, options })
        return {
          active: true,
          visible: true,
          driverKind: 'external',
          url: context.url,
          title: 'External',
          canGoBack: false,
          canGoForward: false,
        }
      },
    } as any
  )

  const state = await (service as any).launchExternalBrowserPage({
    sessionId: 'session-1',
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    userDataDir: '/Users/me/Library/Application Support/Google/Chrome',
    profileDirectory: 'Profile 1',
    useRealKeychain: true,
  })

  assert.equal(state.visible, true)
  assert.deepEqual(calls, [
    {
      sessionId: 'session-1',
      context: browserContext,
      options: {
        executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        userDataDir: '/Users/me/Library/Application Support/Google/Chrome',
        profileDirectory: 'Profile 1',
        useRealKeychain: true,
      },
    },
  ])
})
