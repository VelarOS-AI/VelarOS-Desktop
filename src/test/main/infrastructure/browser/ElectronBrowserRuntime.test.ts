import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { test } from 'bun:test'
import type { WebContents } from 'electron'

import { ElectronBrowserRuntime } from '@velaros/browser-runtime'

import type { BrowserSiteContext } from '../../../../shared/types'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    warn: () => undefined,
  }),
})

class FakeWebContents extends EventEmitter {
  currentUrl = 'https://www.bilibili.com/'
  loading = false
  loadUrlCalls = 0

  public isDestroyed(): boolean {
    return false
  }

  public getURL(): string {
    return this.currentUrl
  }

  public getTitle(): string {
    return ''
  }

  public isLoading(): boolean {
    return this.loading
  }

  public setWindowOpenHandler(): void {}

  public executeJavaScript(): Promise<boolean> {
    return Promise.resolve(true)
  }

  public loadURL(url: string): Promise<void> {
    this.loadUrlCalls += 1
    this.loading = true
    this.currentUrl = url
    queueMicrotask(() => {
      this.loading = false
      this.emit('did-finish-load')
    })
    return Promise.resolve()
  }

  public stop(): void {}
}

interface RuntimeInternals {
  ensureContextPageUnlocked: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<unknown>
  sessionManager: {
    attachWebContents: (sessionId: string, webContents: WebContents) => { url: Nullable<string> }
  }
}

function getRuntimeInternals(runtime: ElectronBrowserRuntime): RuntimeInternals {
  return runtime as unknown as RuntimeInternals
}

test('ElectronBrowserRuntime does not reload a page-driven navigation on re-presentation', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const targetUrl = 'https://search.bilibili.com/all?keyword=velaros'
  const session = internals.sessionManager.attachWebContents(
    'session-1',
    webContents as unknown as WebContents
  )
  session.url = targetUrl
  webContents.loading = true
  queueMicrotask(() => {
    webContents.currentUrl = targetUrl
    webContents.loading = false
    webContents.emit('did-stop-loading')
  })

  await internals.ensureContextPageUnlocked('session-1', {
    url: targetUrl,
    workspaceRoot: '/tmp/browser-workspace',
  })

  assert.equal(webContents.loadUrlCalls, 0)
})

test('ElectronBrowserRuntime still loads explicit context switches', async () => {
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const webContents = new FakeWebContents()
  const targetUrl = 'https://search.bilibili.com/all?keyword=velaros'

  internals.sessionManager.attachWebContents(
    'session-1',
    webContents as unknown as WebContents
  )

  await internals.ensureContextPageUnlocked('session-1', {
    url: targetUrl,
    workspaceRoot: '/tmp/browser-workspace',
  })

  assert.equal(webContents.loadUrlCalls, 1)
  assert.equal(webContents.currentUrl, targetUrl)
})
