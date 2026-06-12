/**
 * @test-meta
 * title: 浏览器工具上下文
 * summary: 主进程 · Agent：浏览器工具上下文在用户操作期间暂停模型浏览器动作。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserToolContext } from '../../../main/agent/context/BrowserTools'

test('BrowserToolContext waits for user idle and emits browser wait phase before model action', async () => {
  const phases: string[] = []
  const calls: string[] = []
  let modelActionDepth = 0
  const browserContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const browserRuntime = {
    waitForUserActivityIdle: async (
      sessionId: string,
      _abortSignal: AbortSignal,
      onWaitStateChange: (sessionId: string, state: 'waiting' | 'idle') => void
    ) => {
      onWaitStateChange(sessionId, 'waiting')
      onWaitStateChange(sessionId, 'idle')
      return { waited: true, waitedMs: 1200 }
    },
    withModelAction: async (_sessionId: string, action: () => Promise<unknown>) => {
      modelActionDepth += 1
      try {
        return await action()
      } finally {
        modelActionDepth -= 1
      }
    },
    openPage: async () => {
      calls.push('openPage')
      assert.equal(modelActionDepth, 1)
    },
    inspectPage: async () => {
      calls.push('inspectPage')
      assert.equal(modelActionDepth, 1)
      return { url: browserContext.url, title: 'Example' }
    },
  }

  const browser = new BrowserToolContext().buildBrowser({
    abortSignal: new AbortController().signal,
    browserRuntime: browserRuntime as any,
    browserSessionId: 'session-1',
    projectSessionId: 'session-1',
    events: {
      emitRuntime: (payload: { teamPhase?: string }) => {
        if (payload.teamPhase) phases.push(payload.teamPhase)
      },
    } as any,
    getBrowserContext: () => browserContext,
    isBrowserModeActive: () => true,
    workspaceRootService: {
      getBrowserSiteContext: () => browserContext,
      hasActiveProjectRoot: () => false,
      enterBrowserSiteContext: () => browserContext,
      clearBrowserSiteContext: () => undefined,
    } as any,
  })

  await browser.inspectPage()

  assert.deepEqual(phases, ['waiting-user-browser', 'executing-tool'])
  assert.deepEqual(calls, ['openPage', 'inspectPage'])
})
