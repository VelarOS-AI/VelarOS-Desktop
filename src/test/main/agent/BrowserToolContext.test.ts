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

test('BrowserToolContext blocks browser runtime calls denied by action policy', async () => {
  const calls: string[] = []
  const browserContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const browserRuntime = {
    waitForUserActivityIdle: async () => ({ waited: false, waitedMs: 0 }),
    openPage: async () => {
      calls.push('openPage')
    },
    performTargetAction: async () => {
      calls.push('performTargetAction')
      return { matched: true }
    },
  }

  const browser = new BrowserToolContext().buildBrowser({
    abortSignal: new AbortController().signal,
    browserActionPolicy: {
      deny: ['click'],
    },
    browserRuntime: browserRuntime as any,
    browserSessionId: 'session-1',
    projectSessionId: 'session-1',
    getBrowserContext: () => browserContext,
    isBrowserModeActive: () => true,
    workspaceRootService: {
      getBrowserSiteContext: () => browserContext,
      hasActiveProjectRoot: () => false,
      enterBrowserSiteContext: () => browserContext,
      clearBrowserSiteContext: () => undefined,
    } as any,
  })

  await assert.rejects(
    () =>
      browser.performTargetAction({
        action: 'click',
        target: {
          css: 'button',
          role: null,
          text: null,
          name: null,
          attributes: {},
        },
      }),
    /浏览器动作被策略拒绝/
  )
  assert.deepEqual(calls, [])
})

test('BrowserToolContext wildcard policy blocks read-only browser runtime calls too', async () => {
  const calls: string[] = []
  const browserContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const browserRuntime = {
    waitForUserActivityIdle: async () => ({ waited: false, waitedMs: 0 }),
    openPage: async () => {
      calls.push('openPage')
    },
    inspectPage: async () => {
      calls.push('inspectPage')
      return { url: browserContext.url, title: 'Example' }
    },
  }

  const browser = new BrowserToolContext().buildBrowser({
    abortSignal: new AbortController().signal,
    browserActionPolicy: {
      deny: ['*'],
    },
    browserRuntime: browserRuntime as any,
    browserSessionId: 'session-1',
    projectSessionId: 'session-1',
    getBrowserContext: () => browserContext,
    isBrowserModeActive: () => true,
    workspaceRootService: {
      getBrowserSiteContext: () => browserContext,
      hasActiveProjectRoot: () => false,
      enterBrowserSiteContext: () => browserContext,
      clearBrowserSiteContext: () => undefined,
    } as any,
  })

  await assert.rejects(() => browser.inspectPage(), /浏览器动作被策略拒绝/)
  assert.deepEqual(calls, [])
})

test('BrowserToolContext asks confirmation for browser actions marked confirm', async () => {
  const calls: string[] = []
  const confirmations: string[] = []
  const browserContext = {
    url: 'https://example.com/',
    workspaceRoot: '/tmp/browser-workspace',
  }
  const browserRuntime = {
    waitForUserActivityIdle: async () => ({ waited: false, waitedMs: 0 }),
    openPage: async () => {
      calls.push('openPage')
    },
    navigatePage: async () => {
      calls.push('navigatePage')
      return { action: 'goto', navigated: true, url: browserContext.url }
    },
  }

  const browser = new BrowserToolContext().buildBrowser({
    abortSignal: new AbortController().signal,
    browserActionPolicy: {
      confirm: ['navigate'],
    },
    browserRuntime: browserRuntime as any,
    browserSessionId: 'session-1',
    projectSessionId: 'session-1',
    execution: {
      awaitConfirmation: async (message: string) => {
        confirmations.push(message)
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

  await browser.navigatePage({ action: 'goto', url: browserContext.url })

  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0] ?? '', /navigate/)
  assert.deepEqual(calls, ['openPage', 'navigatePage'])
})
