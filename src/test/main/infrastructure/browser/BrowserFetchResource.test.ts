/**
 * @test-meta
 * title: 浏览器资源下载
 * summary: 主进程 · 浏览器 fetch 与下载路径解析行为。
 * area: main
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { test } from 'bun:test'
import type { WebContents } from 'electron'

import { ElectronBrowserRuntime } from '@velaros/browser-runtime'

import type { BrowserSiteContext } from '@velaros/core/types'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  }),
})

class FakeDownloadItem {
  public savePath: string | null = null
  public cancelled = false
  public resumed = false

  constructor(
    public readonly filename = 'report.pdf',
    public readonly mimeType = 'application/pdf'
  ) {}

  public pause(): void {}

  public cancel(): void {
    this.cancelled = true
  }

  public setSavePath(path: string): void {
    this.savePath = path
  }

  public resume(): void {
    this.resumed = true
  }

  public getFilename(): string {
    return this.filename
  }

  public getMimeType(): string {
    return this.mimeType
  }

  public getTotalBytes(): number {
    return 1024
  }

  public getReceivedBytes(): number {
    return 0
  }

  public getSavePath(): string {
    return this.savePath ?? ''
  }
}

class FakeWebContents extends EventEmitter {
  currentUrl = 'https://example.com/gallery'
  session = {
    on: () => undefined,
    setPermissionRequestHandler: () => undefined,
  }

  public isDestroyed(): boolean {
    return false
  }

  public getURL(): string {
    return this.currentUrl
  }

  public getTitle(): string {
    return 'Gallery'
  }

  public isLoading(): boolean {
    return false
  }

  public setWindowOpenHandler(): void {}

  public executeJavaScript(): Promise<unknown> {
    return Promise.resolve({
      items: [
        {
          kind: 'image',
          url: 'https://cdn.example.com/photo.jpg',
          fetchable: true,
          tagName: 'img',
          attribute: 'src',
          alt: null,
          width: 100,
          height: 100,
        },
      ],
      truncated: false,
    })
  }
}

interface RuntimeInternals {
  sessionManager: {
    attachWebContents: (sessionId: string, webContents: WebContents) => unknown
    getPendingEventsBroker: () => {
      handleIncomingDownload: (input: {
        sessionId: string
        item: Electron.DownloadItem
        url: string
      }) => void
    }
  }
}

function getRuntimeInternals(runtime: ElectronBrowserRuntime): RuntimeInternals {
  return runtime as unknown as RuntimeInternals
}

test('handleDownload resolves savePath inside browser workspace', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-download-'))
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const sessionId = 'session-download-path'
  const webContents = new FakeWebContents() as unknown as WebContents
  internals.sessionManager.attachWebContents(sessionId, webContents)

  const downloadItem = new FakeDownloadItem()
  internals.sessionManager.getPendingEventsBroker().handleIncomingDownload({
    sessionId,
    item: downloadItem as unknown as Electron.DownloadItem,
    url: 'https://example.com/report.pdf',
  })

  const context: BrowserSiteContext = {
    url: 'https://example.com/gallery',
    workspaceRoot,
  }

  const result = await runtime.handleDownload(sessionId, context, {
    action: 'accept',
    savePath: 'downloads/report.pdf',
  })

  assert.equal(result.savePath, resolve(workspaceRoot, 'downloads/report.pdf'))
  assert.equal(downloadItem.savePath, resolve(workspaceRoot, 'downloads/report.pdf'))
  assert.equal(downloadItem.resumed, true)

  await runtime.closeSession(sessionId)
  await rm(workspaceRoot, { recursive: true, force: true })
})

test('listMediaSources returns normalized media items', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-media-'))
  const runtime = new ElectronBrowserRuntime()
  const internals = getRuntimeInternals(runtime)
  const sessionId = 'session-media-list'
  const webContents = new FakeWebContents() as unknown as WebContents
  internals.sessionManager.attachWebContents(sessionId, webContents)

  const context: BrowserSiteContext = {
    url: 'https://example.com/gallery',
    workspaceRoot,
  }

  const result = await runtime.listMediaSources(sessionId, context, { limit: 5 })

  assert.equal(result.url, 'https://example.com/gallery')
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0]?.kind, 'image')
  assert.equal(result.items[0]?.fetchable, true)

  await runtime.closeSession(sessionId)
  await rm(workspaceRoot, { recursive: true, force: true })
})
