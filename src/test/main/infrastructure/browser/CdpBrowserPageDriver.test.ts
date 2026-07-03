/**
 * @test-meta
 * title: CDP 浏览器页面驱动
 * summary: 主进程 · 基础设施浏览器基础设施：CDP 页面驱动通过 Runtime.evaluate 执行页面脚本。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  CdpBrowserPageDriver,
  type CdpBrowserPageDriverTransport,
  type CdpWebSocketLike,
  CdpWebSocketTransport,
} from '@velaros/browser-runtime'

class FakeCdpSocket implements CdpWebSocketLike {
  public sentMessages: string[] = []
  private readonly listeners = new Map<string, Set<(event: Event) => void>>()

  public send(data: string): void {
    this.sentMessages.push(data)
  }

  public close(): void {}

  public addEventListener(type: string, listener: (event: Event) => void): void {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  public removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  public emitOpen(): void {
    for (const listener of this.listeners.get('open') ?? []) {
      listener(new Event('open'))
    }
  }

  public emitMessage(payload: unknown): void {
    const event = { data: JSON.stringify(payload) } as MessageEvent
    for (const listener of this.listeners.get('message') ?? []) {
      listener(event)
    }
  }

  public emitClose(): void {
    for (const listener of this.listeners.get('close') ?? []) {
      listener(new Event('close'))
    }
  }
}

test('CdpBrowserPageDriver disposes itself when the CDP transport closes', () => {
  const socket = new FakeCdpSocket()
  const transport = new CdpWebSocketTransport({ socket, timeoutMs: 50 })
  let disposeCount = 0
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    initialTitle: 'Example',
    onDispose: () => {
      disposeCount += 1
    },
  })

  socket.emitClose()

  assert.equal(driver.isDestroyed(), true)
  assert.equal(disposeCount, 1)
  socket.emitClose()
  assert.equal(disposeCount, 1)
})

test('CdpBrowserPageDriver evaluates page scripts through Runtime.evaluate', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {
        result: {
          type: 'object',
          value: {
            url: 'https://example.com/next',
            title: 'Next',
            ok: true,
          },
        },
      } as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    initialTitle: 'Example',
  })

  const result = await driver.executeJavaScript<{ ok: boolean }>('(() => ({ ok: true }))()', true)

  assert.deepEqual(result, {
    url: 'https://example.com/next',
    title: 'Next',
    ok: true,
  })
  assert.equal(driver.getURL(), 'https://example.com/next')
  assert.equal(driver.getTitle(), 'Next')
  assert.equal(calls[0]?.method, 'Runtime.evaluate')
  assert.equal(calls[0]?.params?.expression, '(() => ({ ok: true }))()')
  assert.equal(calls[0]?.params?.awaitPromise, true)
  assert.equal(calls[0]?.params?.returnByValue, true)
  assert.equal(calls[0]?.params?.userGesture, true)
})

test('CdpBrowserPageDriver converts CDP exception details into AppError', async () => {
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({
      exceptionDetails: {
        text: 'Uncaught',
        exception: {
          description: 'Error: boom',
        },
      },
    }) as T,
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await assert.rejects(
    () => driver.executeJavaScript('throw new Error("boom")'),
    /浏览器 CDP 脚本执行失败：Error: boom/
  )
})

test('CdpBrowserPageDriver navigates with Page.navigate and refreshes page state', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      if (method === 'Runtime.evaluate') return {
          result: {
            type: 'object',
            value: {
              url: 'https://example.com/docs',
              title: 'Docs',
            },
          },
        } as T

      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    initialTitle: 'Example',
  })

  const state = await driver.navigateTo('https://example.com/docs')

  assert.deepEqual(state, {
    url: 'https://example.com/docs',
    title: 'Docs',
  })
  assert.deepEqual(calls.map((call) => call.method), ['Page.navigate', 'Runtime.evaluate'])
  assert.equal(calls[0]?.params?.url, 'https://example.com/docs')
  assert.match(String(calls[1]?.params?.expression), /document.title/)
})

test('CdpBrowserPageDriver brings external page target to front', async () => {
  const methods: string[] = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(method: string): Promise<T> => {
      methods.push(method)
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.bringToFront()

  assert.deepEqual(methods, ['Page.bringToFront'])
})

test('CdpBrowserPageDriver lists page targets from the DevTools target list', async () => {
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({} as T),
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    initialTitle: 'Example',
    targetListUrl: 'http://127.0.0.1:9222/json/list',
    activeTargetId: 'page-1',
    fetch: async () =>
      new Response(
        JSON.stringify([
          {
            id: 'page-1',
            type: 'page',
            url: 'https://example.com/',
            title: 'Example',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-1',
          },
          {
            id: 'page-2',
            type: 'page',
            url: 'https://example.com/docs',
            title: 'Docs',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-2',
          },
          {
            id: 'worker-1',
            type: 'service_worker',
            url: 'https://example.com/sw.js',
            title: 'Worker',
          },
        ])
      ),
  })

  const result = await (driver as any).listPageTargets()

  assert.deepEqual(result, [
    {
      id: 'page-1',
      type: 'page',
      url: 'https://example.com/',
      title: 'Example',
      active: true,
    },
    {
      id: 'page-2',
      type: 'page',
      url: 'https://example.com/docs',
      title: 'Docs',
      active: false,
    },
  ])
})

test('CdpBrowserPageDriver connects a selected page target from the DevTools target list', async () => {
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({} as T),
  }
  const connected: Array<{ url: string; initialUrl?: string; initialTitle?: string }> = []
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    initialTitle: 'Example',
    targetListUrl: 'http://127.0.0.1:9222/json/list',
    activeTargetId: 'page-1',
    fetch: async () =>
      new Response(
        JSON.stringify([
          {
            id: 'page-1',
            type: 'page',
            url: 'https://example.com/',
            title: 'Example',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-1',
          },
          {
            id: 'page-2',
            type: 'page',
            url: 'https://example.com/docs',
            title: 'Docs',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-2',
          },
        ])
      ),
    connectPageDriver: async (url, options) => {
      connected.push({
        url,
        initialUrl: options.initialUrl ?? undefined,
        initialTitle: options.initialTitle ?? undefined,
      })
      return new CdpBrowserPageDriver({
        transport,
        initialUrl: options.initialUrl ?? undefined,
        initialTitle: options.initialTitle ?? undefined,
        targetListUrl: 'http://127.0.0.1:9222/json/list',
        activeTargetId: 'page-2',
      })
    },
  })

  const nextDriver = await (driver as any).switchPageTarget({ targetId: 'page-2' })

  assert.deepEqual(connected, [
    {
      url: 'ws://127.0.0.1:9222/devtools/page/page-2',
      initialUrl: 'https://example.com/docs',
      initialTitle: 'Docs',
    },
  ])
  assert.equal(nextDriver.getURL(), 'https://example.com/docs')
  assert.equal(nextDriver.getTitle(), 'Docs')
})

test('CdpBrowserPageDriver captures viewport screenshots through Page.captureScreenshot', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFeAJ5gQGj4QAAAABJRU5ErkJggg=='
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {
        data: pngBase64,
      } as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const screenshot = await driver.captureScreenshot({
    mode: 'viewport',
    metadata: {
      viewportWidth: 1280,
      viewportHeight: 720,
      scrollX: 12,
      scrollY: 24,
      documentWidth: 1280,
      documentHeight: 1400,
      deviceScaleFactor: 1,
      zoomFactor: 1,
      cursor: null,
      elementLabels: [],
      elementLegend: [],
      stability: null,
      recentEvents: [],
      login: {
        requiresLogin: false,
        confidence: 0,
        reason: 'none',
        signals: [],
        passwordInputs: 0,
        usernameInputs: 0,
        loginButtons: 0,
        loginLinks: 0,
        forms: 0,
      },
    },
  })

  assert.equal(calls[0]?.method, 'Page.captureScreenshot')
  assert.equal(calls[0]?.params?.format, 'png')
  assert.equal(screenshot.bytes.length > 0, true)
  assert.equal(screenshot.capture.mode, 'viewport')
  assert.equal(screenshot.capture.x, 12)
  assert.equal(screenshot.capture.y, 24)
  assert.equal(screenshot.capture.width, 1280)
  assert.equal(screenshot.capture.height, 720)
})

test('CdpBrowserPageDriver sends keyboard input through CDP', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.typeText({ text: 'hello' })
  await driver.pressKey({
    key: 'Enter',
    modifiers: ['shift', 'control'],
    repeat: 2,
  })

  assert.deepEqual(calls.map((call) => call.method), [
    'Input.insertText',
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
  ])
  assert.deepEqual(calls[0]?.params, { text: 'hello' })
  assert.deepEqual(calls[1]?.params, {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    modifiers: 10,
  })
  assert.deepEqual(calls[2]?.params, {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    modifiers: 10,
  })
})

test('CdpBrowserPageDriver normalizes modifier key chords', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.pressKey({ key: 'Ctrl+a' })
  await driver.pressKey({ key: 'Command+Shift+p' })

  assert.deepEqual(calls.map((call) => call.method), [
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
    'Input.dispatchKeyEvent',
  ])
  assert.deepEqual(calls[0]?.params, {
    type: 'keyDown',
    key: 'a',
    code: 'KeyA',
    modifiers: 2,
  })
  assert.deepEqual(calls[1]?.params, {
    type: 'keyUp',
    key: 'a',
    code: 'KeyA',
    modifiers: 2,
  })
  assert.deepEqual(calls[2]?.params, {
    type: 'keyDown',
    key: 'p',
    code: 'KeyP',
    modifiers: 12,
  })
  assert.deepEqual(calls[3]?.params, {
    type: 'keyUp',
    key: 'p',
    code: 'KeyP',
    modifiers: 12,
  })
})

test('CdpBrowserPageDriver sends mouse input through CDP', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.moveMouse({ x: 42, y: 84 })
  await driver.clickCoordinates({
    x: 42,
    y: 84,
    button: 'right',
    clickCount: 2,
  })

  assert.deepEqual(calls.map((call) => call.method), [
    'Input.dispatchMouseEvent',
    'Input.dispatchMouseEvent',
    'Input.dispatchMouseEvent',
  ])
  assert.deepEqual(calls[0]?.params, {
    type: 'mouseMoved',
    x: 42,
    y: 84,
    button: 'none',
    clickCount: 0,
  })
  assert.deepEqual(calls[1]?.params, {
    type: 'mousePressed',
    x: 42,
    y: 84,
    button: 'right',
    clickCount: 2,
  })
  assert.deepEqual(calls[2]?.params, {
    type: 'mouseReleased',
    x: 42,
    y: 84,
    button: 'right',
    clickCount: 2,
  })
})

test('CdpBrowserPageDriver drags between viewport coordinates with the left button held', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport }) as CdpBrowserPageDriver & {
    dragCoordinates(options: {
      startX: number
      startY: number
      endX: number
      endY: number
      steps?: number
    }): Promise<void>
  }

  await driver.dragCoordinates({
    startX: 10,
    startY: 20,
    endX: 110,
    endY: 220,
    steps: 4,
  })

  assert.deepEqual(
    calls.map((call) => call.method),
    [
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
    ]
  )
  assert.deepEqual(calls[0]?.params, {
    type: 'mouseMoved',
    x: 10,
    y: 20,
  })
  assert.deepEqual(calls[1]?.params, {
    type: 'mousePressed',
    x: 10,
    y: 20,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  assert.deepEqual(calls[2]?.params, {
    type: 'mouseMoved',
    x: 35,
    y: 70,
    button: 'left',
    buttons: 1,
  })
  assert.deepEqual(calls[5]?.params, {
    type: 'mouseMoved',
    x: 110,
    y: 220,
    button: 'left',
    buttons: 1,
  })
  assert.deepEqual(calls[6]?.params, {
    type: 'mouseReleased',
    x: 110,
    y: 220,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  })
})

test('CdpBrowserPageDriver sets viewport through CDP emulation', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.setViewport({ width: 1024, height: 768 })

  assert.deepEqual(calls, [
    {
      method: 'Emulation.setDeviceMetricsOverride',
      params: {
        width: 1024,
        height: 768,
        deviceScaleFactor: 1,
        mobile: false,
      },
    },
  ])
})

test('CdpBrowserPageDriver sets file input files through CDP DOM commands', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } } as T
      if (method === 'DOM.querySelector') return { nodeId: 7 } as T
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const matched = await driver.setFileInputFiles({
    selector: 'input[type="file"]',
    files: ['/tmp/browser-workspace/upload.txt'],
  })

  assert.equal(matched, true)
  assert.deepEqual(calls, [
    { method: 'DOM.enable', params: undefined },
    { method: 'DOM.getDocument', params: undefined },
    {
      method: 'DOM.querySelector',
      params: { nodeId: 1, selector: 'input[type="file"]' },
    },
    {
      method: 'DOM.setFileInputFiles',
      params: { nodeId: 7, files: ['/tmp/browser-workspace/upload.txt'] },
    },
  ])
})

test('CdpBrowserPageDriver prints PDFs through CDP', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const pdfBytes = Buffer.from('%PDF-1.4 external')
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return { data: pdfBytes.toString('base64') } as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const printed = await driver.printToPdf({ printBackground: false })

  assert.deepEqual([...printed], [...pdfBytes])
  assert.deepEqual(calls, [
    {
      method: 'Page.printToPDF',
      params: {
        printBackground: false,
      },
    },
  ])
})

test('CdpBrowserPageDriver fetches resources through the page context', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const resourceBytes = Buffer.from('external resource')
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {
        result: {
          type: 'object',
          value: {
            ok: true,
            status: 200,
            mimeType: 'text/plain',
            contentLength: String(resourceBytes.byteLength),
            data: resourceBytes.toString('base64'),
          },
        },
      } as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const fetched = await driver.fetchResource({
    url: 'https://cdn.example.com/file.txt',
    referer: 'https://example.com/page',
  })

  assert.equal(fetched.ok, true)
  assert.equal(fetched.status, 200)
  assert.equal(fetched.mimeType, 'text/plain')
  assert.deepEqual([...fetched.bytes], [...resourceBytes])
  assert.equal(calls[0]?.method, 'Runtime.evaluate')
  assert.match(String(calls[0]?.params?.expression), /credentials: 'include'/)
  assert.match(String(calls[0]?.params?.expression), /https:\/\/cdn\.example\.com\/file\.txt/)
})

test('CdpBrowserPageDriver sets page zoom through CDP emulation', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  assert.equal(driver.getPageZoomFactor(), 1)
  await driver.setPageZoomFactor(1.25)

  assert.equal(driver.getPageZoomFactor(), 1.25)
  assert.deepEqual(calls, [
    {
      method: 'Emulation.setPageScaleFactor',
      params: {
        pageScaleFactor: 1.25,
      },
    },
  ])
})

test('CdpBrowserPageDriver configures media emulation through CDP', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const result = await driver.configureEmulation({
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })

  assert.deepEqual(calls, [
    {
      method: 'Emulation.setEmulatedMedia',
      params: {
        features: [
          { name: 'prefers-color-scheme', value: 'dark' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      },
    },
  ])
  assert.deepEqual(result, {
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: null,
    locale: null,
    geolocation: null,
    cpuThrottlingRate: 1,
    networkThrottling: 'none',
  })
})

test('CdpBrowserPageDriver configures cpu and network throttling through CDP emulation', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const result = await driver.configureEmulation({
    cpuThrottlingRate: 4,
    networkThrottling: 'slow-3g',
  })

  assert.deepEqual(calls, [
    {
      method: 'Emulation.setCPUThrottlingRate',
      params: { rate: 4 },
    },
    {
      method: 'Network.emulateNetworkConditions',
      params: {
        offline: false,
        latency: 2000,
        downloadThroughput: (500 * 1000) / 8 * 0.8,
        uploadThroughput: (500 * 1000) / 8 * 0.8,
      },
    },
  ])
  assert.equal(result.cpuThrottlingRate, 4)
  assert.equal(result.networkThrottling, 'slow-3g')

  // offline 与节流共用同一 CDP 命令：开 offline 不应丢掉节流参数
  calls.length = 0
  await driver.configureNetwork({ offline: true })
  assert.deepEqual(calls, [
    {
      method: 'Network.emulateNetworkConditions',
      params: {
        offline: true,
        latency: 2000,
        downloadThroughput: (500 * 1000) / 8 * 0.8,
        uploadThroughput: (500 * 1000) / 8 * 0.8,
      },
    },
  ])

  // 关闭节流恢复原速
  calls.length = 0
  await driver.configureEmulation({ networkThrottling: 'none', cpuThrottlingRate: 1 })
  assert.deepEqual(calls, [
    {
      method: 'Emulation.setCPUThrottlingRate',
      params: { rate: 1 },
    },
    {
      method: 'Network.emulateNetworkConditions',
      params: {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      },
    },
  ])
})

test('CdpBrowserPageDriver configures timezone, locale, and geolocation through CDP emulation', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  const result = await driver.configureEmulation({
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    geolocation: {
      latitude: 31.2304,
      longitude: 121.4737,
      accuracy: 12,
    },
  } as Parameters<typeof driver.configureEmulation>[0])

  assert.deepEqual(calls, [
    {
      method: 'Emulation.setTimezoneOverride',
      params: {
        timezoneId: 'Asia/Shanghai',
      },
    },
    {
      method: 'Emulation.setLocaleOverride',
      params: {
        locale: 'zh-CN',
      },
    },
    {
      method: 'Emulation.setGeolocationOverride',
      params: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
    },
  ])
  assert.deepEqual(result, {
    colorScheme: 'no-preference',
    reducedMotion: 'no-preference',
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    geolocation: {
      latitude: 31.2304,
      longitude: 121.4737,
      accuracy: 12,
    },
    cpuThrottlingRate: 1,
    networkThrottling: 'none',
  })
})

test('CdpBrowserPageDriver records console diagnostics from CDP events', () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/page',
    initialTitle: 'Example',
  })

  emit('Runtime.consoleAPICalled', {
    type: 'warning',
    args: [
      { type: 'string', value: 'watch it' },
      { type: 'number', value: 42 },
    ],
    stackTrace: {
      callFrames: [
        {
          url: 'https://example.com/app.js',
          lineNumber: 9,
          columnNumber: 4,
        },
      ],
    },
    timestamp: 1_700_000_000_000,
  })

  const entries = driver.readDiagnostics({ limit: 5, clear: true })

  assert.deepEqual(calls.map((call) => call.method), ['Runtime.enable', 'Network.enable', 'Page.enable'])
  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.kind, 'console')
  assert.equal(entries[0]?.level, 'warning')
  assert.equal(entries[0]?.message, 'watch it 42')
  assert.equal(entries[0]?.url, 'https://example.com/app.js')
  assert.equal(entries[0]?.line, 10)
  assert.equal(entries[0]?.column, 5)
  assert.deepEqual(driver.readDiagnostics({ limit: 5 }), [])
})

test('CdpBrowserPageDriver records uncaught page exceptions from CDP events', () => {
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({} as T),
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/app',
  })

  emit('Runtime.exceptionThrown', {
    timestamp: 123456,
    exceptionDetails: {
      text: 'Uncaught',
      url: 'https://example.com/app.js',
      lineNumber: 41,
      columnNumber: 7,
      exception: {
        type: 'object',
        description: 'TypeError: missing value\n    at app.js:42:8',
      },
    },
  })

  const diagnostics = driver.readDiagnostics({ limit: 5 })

  assert.equal(diagnostics[0]?.kind, 'page-error')
  assert.equal(diagnostics[0]?.level, 'error')
  assert.equal(diagnostics[0]?.message, 'TypeError: missing value\n    at app.js:42:8')
  assert.equal(diagnostics[0]?.url, 'https://example.com/app.js')
  assert.equal(diagnostics[0]?.line, 42)
  assert.equal(diagnostics[0]?.column, 8)
  assert.deepEqual(diagnostics[0]?.details, {
    text: 'Uncaught',
    exceptionType: 'object',
  })
})

test('CdpBrowserPageDriver records failed network diagnostics from CDP events', () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
  })

  emit('Network.requestWillBeSent', {
    requestId: 'r1',
    type: 'Fetch',
    request: {
      method: 'POST',
      url: 'https://example.com/api/login',
    },
    wallTime: 1_700_000_000,
  })
  emit('Network.responseReceived', {
    requestId: 'r1',
    type: 'Fetch',
    response: {
      url: 'https://example.com/api/login',
      status: 401,
      statusText: 'Unauthorized',
      mimeType: 'application/json',
    },
  })
  emit('Network.loadingFailed', {
    requestId: 'r2',
    type: 'Script',
    errorText: 'net::ERR_BLOCKED_BY_CLIENT',
  })

  const entries = driver.readDiagnostics({ limit: 5, clear: true })

  assert.deepEqual(calls.map((call) => call.method), ['Runtime.enable', 'Network.enable', 'Page.enable'])
  assert.equal(entries.length, 2)
  assert.equal(entries[0]?.kind, 'network')
  assert.equal(entries[0]?.level, 'warning')
  assert.equal(entries[0]?.message, 'POST 401 https://example.com/api/login')
  assert.deepEqual(entries[0]?.details, {
    requestId: 'r1',
    method: 'POST',
    status: 401,
    statusText: 'Unauthorized',
    resourceType: 'Fetch',
    mimeType: 'application/json',
  })
  assert.equal(entries[1]?.kind, 'network')
  assert.equal(entries[1]?.level, 'error')
  assert.equal(entries[1]?.message, 'Script request failed: net::ERR_BLOCKED_BY_CLIENT')
})

test('CdpBrowserPageDriver records successful network diagnostics from CDP events', () => {
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({} as T),
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
  })

  emit('Network.requestWillBeSent', {
    requestId: 'ok-1',
    type: 'Fetch',
    request: {
      method: 'GET',
      url: 'https://example.com/api/profile',
    },
  })
  emit('Network.responseReceived', {
    requestId: 'ok-1',
    type: 'Fetch',
    response: {
      url: 'https://example.com/api/profile',
      status: 200,
      statusText: 'OK',
      mimeType: 'application/json',
      fromDiskCache: false,
      fromServiceWorker: true,
    },
  })

  const entries = driver.readDiagnostics({ limit: 5, clear: true })

  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.kind, 'network')
  assert.equal(entries[0]?.level, 'info')
  assert.equal(entries[0]?.message, 'GET 200 https://example.com/api/profile')
  assert.equal(entries[0]?.url, 'https://example.com/api/profile')
  assert.equal(entries[0]?.code, 200)
  assert.deepEqual(entries[0]?.details, {
    requestId: 'ok-1',
    method: 'GET',
    status: 200,
    statusText: 'OK',
    resourceType: 'Fetch',
    mimeType: 'application/json',
    fromDiskCache: false,
    fromServiceWorker: true,
  })
})

test('CdpBrowserPageDriver reads network response bodies through CDP and truncates output', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      if (method === 'Network.getResponseBody') return {
          body: '{"ok":true}',
          base64Encoded: false,
        } as T

      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
  })

  const result = await (driver as any).readNetworkResponseBody({
    requestId: 'ok-1',
    maxChars: 5,
  })

  assert.deepEqual(calls, [
    {
      method: 'Network.getResponseBody',
      params: { requestId: 'ok-1' },
    },
  ])
  assert.deepEqual(result, {
    requestId: 'ok-1',
    body: '{"ok"',
    base64Encoded: false,
    bodyLength: 11,
    returnedChars: 5,
    bodyTruncated: true,
  })
})

test('CdpBrowserPageDriver reads tracked network request details and optional response body', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      if (method === 'Network.getResponseBody') return {
          body: '{"ok":true}',
          base64Encoded: false,
        } as T

      return {} as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
  })

  emit('Network.requestWillBeSent', {
    requestId: 'api-1',
    type: 'Fetch',
    timestamp: 10,
    wallTime: 1_700_000_000.5,
    request: {
      method: 'POST',
      url: 'https://example.com/api/profile',
      headers: {
        'Content-Type': 'application/json',
      },
      postData: '{"name":"Ada"}',
    },
  })
  emit('Network.responseReceived', {
    requestId: 'api-1',
    type: 'Fetch',
    response: {
      url: 'https://example.com/api/profile',
      status: 201,
      statusText: 'Created',
      headers: {
        'Content-Type': 'application/json',
      },
      mimeType: 'application/json',
      protocol: 'h2',
      fromDiskCache: false,
      fromServiceWorker: true,
      encodedDataLength: 123,
      remoteIPAddress: '203.0.113.10',
      remotePort: 443,
      timing: {
        requestTime: 10,
        receiveHeadersEnd: 42.5,
      },
    },
  })
  emit('Network.loadingFinished', {
    requestId: 'api-1',
    timestamp: 10.2,
    encodedDataLength: 456,
  })

  const result = await (driver as any).readNetworkRequestDetails({
    requestId: 'api-1',
    includeResponseBody: true,
    maxBodyChars: 5,
  })

  assert.equal(
    calls.some(
      (call) =>
        call.method === 'Network.getResponseBody'
        && call.params?.requestId === 'api-1'
    ),
    true
  )
  assert.deepEqual(result, {
    requestId: 'api-1',
    request: {
      method: 'POST',
      url: 'https://example.com/api/profile',
      headers: {
        'Content-Type': 'application/json',
      },
      postData: '{"name":"Ada"}',
      resourceType: 'Fetch',
      timestamp: 10,
      wallTime: 1_700_000_000.5,
    },
    response: {
      status: 201,
      statusText: 'Created',
      headers: {
        'Content-Type': 'application/json',
      },
      mimeType: 'application/json',
      protocol: 'h2',
      fromDiskCache: false,
      fromServiceWorker: true,
      encodedDataLength: 456,
      remoteIPAddress: '203.0.113.10',
      remotePort: 443,
      timing: {
        requestTime: 10,
        receiveHeadersEnd: 42.5,
      },
    },
    failure: null,
    durationMs: 200,
    responseBody: {
      body: '{"ok"',
      base64Encoded: false,
      bodyLength: 11,
      returnedChars: 5,
      bodyTruncated: true,
    },
  })
})

test('CdpBrowserPageDriver waits for CDP network idle after pending requests finish', async () => {
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(): Promise<T> => ({} as T),
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
  })

  emit('Network.requestWillBeSent', {
    requestId: 'api-1',
    type: 'Fetch',
    timestamp: 10,
    request: {
      method: 'GET',
      url: 'https://example.com/api/profile',
      headers: {},
    },
  })
  let settled = false
  const startedAt = Date.now()
  const wait = (driver as any)
    .waitForNetworkIdle({ idleMs: 20, timeoutMs: 500 })
    .then(() => {
      settled = true
    })

  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(settled, false)

  emit('Network.loadingFinished', {
    requestId: 'api-1',
    timestamp: 10.1,
    encodedDataLength: 100,
  })
  await wait

  assert.equal(settled, true)
  assert.equal(Date.now() - startedAt < 250, true)
})

test('CdpBrowserPageDriver auto-accepts alert and beforeunload dialogs', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const emit = (method: string, params: unknown) => {
    for (const listener of listeners.get(method) ?? []) {
      listener(params)
    }
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/form',
    initialTitle: 'Example',
  })

  emit('Page.javascriptDialogOpening', {
    type: 'alert',
    message: 'Saved',
    url: 'https://example.com/form',
  })
  emit('Page.javascriptDialogOpening', {
    type: 'confirm',
    message: 'Delete?',
    url: 'https://example.com/form',
  })
  await Promise.resolve()

  assert.ok(calls.some((call) => call.method === 'Page.enable'))
  assert.deepEqual(
    calls.filter((call) => call.method === 'Page.handleJavaScriptDialog'),
    [
      {
        method: 'Page.handleJavaScriptDialog',
        params: { accept: true },
      },
    ]
  )
  const entries = driver.readDiagnostics({ limit: 5 })
  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.kind, 'dialog')
  assert.equal(entries[0]?.level, 'info')
  assert.equal(entries[0]?.details?.type, 'alert')
  assert.equal(entries[0]?.details?.autoAccepted, true)
})

test('CdpBrowserPageDriver configures CDP downloads and emits download items', () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: <T = unknown>(method: string, listener: (params: T) => void): (() => void) => {
      const methodListeners = listeners.get(method) ?? new Set<(params: unknown) => void>()
      const wrapped = listener as (params: unknown) => void
      methodListeners.add(wrapped)
      listeners.set(method, methodListeners)
      return () => methodListeners.delete(wrapped)
    },
  }
  const downloads: Array<{
    url: string | null
    item: {
      getFilename(): string
      getTotalBytes(): number
      getReceivedBytes(): number
      cancel(): void
    }
  }> = []
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/',
    downloadPath: '/tmp/cdp-downloads',
  })
  driver.onDownload((event) => downloads.push(event))

  for (const listener of listeners.get('Browser.downloadWillBegin') ?? []) {
    listener({
      guid: 'download-guid-1',
      url: 'https://example.com/report.pdf',
      suggestedFilename: 'report.pdf',
    })
  }

  assert.equal(downloads.length, 1)
  assert.equal(downloads[0]?.url, 'https://example.com/report.pdf')
  assert.equal(downloads[0]?.item.getFilename(), 'report.pdf')
  assert.equal(downloads[0]?.item.getTotalBytes(), 0)

  for (const listener of listeners.get('Browser.downloadProgress') ?? []) {
    listener({
      guid: 'download-guid-1',
      totalBytes: 42,
      receivedBytes: 17,
      state: 'inProgress',
    })
  }
  assert.equal(downloads[0]?.item.getReceivedBytes(), 17)

  downloads[0]?.item.cancel()

  assert.deepEqual(calls.map((call) => call.method), [
    'Runtime.enable',
    'Network.enable',
    'Browser.setDownloadBehavior',
    'Page.enable',
    'Browser.cancelDownload',
  ])
  assert.deepEqual(calls[2]?.params, {
    behavior: 'allowAndName',
    downloadPath: '/tmp/cdp-downloads',
    eventsEnabled: true,
  })
  assert.deepEqual(calls[4]?.params, { guid: 'download-guid-1' })
})

test('CdpBrowserPageDriver grants browser permissions through CDP', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({ transport })

  await driver.grantPermissions(['geolocation', 'clipboardReadWrite'], 'https://example.com')

  assert.deepEqual(calls, [
    {
      method: 'Browser.grantPermissions',
      params: {
        permissions: ['geolocation', 'clipboardReadWrite'],
        origin: 'https://example.com',
      },
    },
  ])
})

test('CdpBrowserPageDriver reads cookies through the CDP Network domain', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {
        cookies: [
          {
            name: 'session',
            value: 'secret',
            domain: 'example.com',
            path: '/',
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
      } as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  const cookies = await driver.readCookies()

  assert.deepEqual(calls, [
    {
      method: 'Network.getCookies',
      params: {
        urls: ['https://example.com/account'],
      },
    },
  ])
  assert.equal(cookies.length, 1)
  assert.equal(cookies[0]?.name, 'session')
  assert.equal(cookies[0]?.value, 'secret')
  assert.equal(cookies[0]?.httpOnly, true)
  assert.equal(cookies[0]?.secure, true)
  assert.equal(cookies[0]?.sameSite, 'Lax')
})

test('CdpBrowserPageDriver reads frame origin storage through the CDP DOMStorage domain', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      if (method === 'Page.getFrameTree') return {
          frameTree: {
            frame: { url: 'https://example.com/app' },
            childFrames: [
              { frame: { url: 'https://cdn.example.net/widget' } },
              { frame: { url: 'about:blank' } },
            ],
          },
        } as T
      if (method === 'DOMStorage.getDOMStorageItems') {
        const storageId = params?.storageId as { securityOrigin?: string; isLocalStorage?: boolean }
        if (storageId.securityOrigin === 'https://example.com' && storageId.isLocalStorage) return { entries: [['theme', 'dark']] } as T
        if (storageId.securityOrigin === 'https://cdn.example.net' && storageId.isLocalStorage) return { entries: [['token', 'abcdef']] } as T
        return { entries: [] } as T
      }

      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/app',
    initialTitle: 'App',
  })

  const origins = await driver.readStorageOrigins?.({
    includeLocalStorage: true,
    includeSessionStorage: false,
    limit: 10,
    maxValueChars: 4,
  })

  assert.deepEqual(origins, [
    {
      origin: 'https://example.com',
      localStorage: [{ name: 'theme', value: 'dark', valueTruncated: false }],
    },
    {
      origin: 'https://cdn.example.net',
      localStorage: [{ name: 'token', value: 'abcd', valueTruncated: true }],
    },
  ])
  assert.deepEqual(calls.map((call) => call.method), [
    'Page.getFrameTree',
    'DOMStorage.enable',
    'DOMStorage.getDOMStorageItems',
    'DOMStorage.getDOMStorageItems',
  ])
})

test('CdpBrowserPageDriver can read the full browser cookie jar', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {
        cookies: [
          {
            name: 'session',
            value: 'secret',
            domain: 'example.com',
            path: '/',
          },
        ],
      } as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  const cookies = await driver.readCookies({ scope: 'all' })

  assert.deepEqual(calls, [
    {
      method: 'Network.getAllCookies',
      params: undefined,
    },
  ])
  assert.equal(cookies[0]?.name, 'session')
})

test('CdpBrowserPageDriver configures extra HTTP headers and offline mode', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  const result = await driver.configureNetwork({
    offline: true,
    extraHTTPHeaders: {
      'X-Test-Run': 'browser-agent',
      Authorization: 'Bearer token',
    },
  })

  assert.deepEqual(calls, [
    {
      method: 'Network.setExtraHTTPHeaders',
      params: {
        headers: {
          'X-Test-Run': 'browser-agent',
          Authorization: 'Bearer token',
        },
      },
    },
    {
      method: 'Network.emulateNetworkConditions',
      params: {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      },
    },
  ])
  assert.deepEqual(result, {
    offline: true,
    extraHTTPHeaders: {
      'X-Test-Run': 'browser-agent',
      Authorization: 'Bearer token',
    },
    blockedURLPatterns: [],
    blockedResourceTypes: [],
    mockResponses: [],
  })
})

test('CdpBrowserPageDriver blocks matching URL patterns through the CDP Fetch domain', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, (params: unknown) => void>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: (method, listener) => {
      listeners.set(method, listener as (params: unknown) => void)
      return () => listeners.delete(method)
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  calls.splice(0, calls.length)
  const result = await driver.configureNetwork({
    blockedURLPatterns: ['*://*/analytics/*'],
  } as Parameters<typeof driver.configureNetwork>[0])
  listeners.get('Fetch.requestPaused')?.({
    requestId: 'intercept-1',
    request: {
      url: 'https://example.com/analytics/app.js',
    },
  })
  await Promise.resolve()

  assert.deepEqual(result, {
    offline: false,
    extraHTTPHeaders: {},
    blockedURLPatterns: ['*://*/analytics/*'],
    blockedResourceTypes: [],
    mockResponses: [],
  })
  assert.deepEqual(calls, [
    {
      method: 'Fetch.enable',
      params: {
        patterns: [
          {
            urlPattern: '*://*/analytics/*',
            requestStage: 'Request',
          },
        ],
      },
    },
    {
      method: 'Fetch.failRequest',
      params: {
        requestId: 'intercept-1',
        errorReason: 'BlockedByClient',
      },
    },
  ])
})

test('CdpBrowserPageDriver limits blocked URL patterns to matching resource types', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, (params: unknown) => void>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: (method, listener) => {
      listeners.set(method, listener as (params: unknown) => void)
      return () => listeners.delete(method)
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  calls.splice(0, calls.length)
  const result = await driver.configureNetwork({
    blockedURLPatterns: ['*://*/assets/*'],
    blockedResourceTypes: ['script'],
  } as Parameters<typeof driver.configureNetwork>[0])
  listeners.get('Fetch.requestPaused')?.({
    requestId: 'script-1',
    resourceType: 'Script',
    request: {
      url: 'https://example.com/assets/app.js',
    },
  })
  await Promise.resolve()
  listeners.get('Fetch.requestPaused')?.({
    requestId: 'image-1',
    resourceType: 'Image',
    request: {
      url: 'https://example.com/assets/logo.png',
    },
  })
  await Promise.resolve()

  assert.deepEqual(result, {
    offline: false,
    extraHTTPHeaders: {},
    blockedURLPatterns: ['*://*/assets/*'],
    blockedResourceTypes: ['Script'],
    mockResponses: [],
  })
  assert.deepEqual(calls, [
    {
      method: 'Fetch.enable',
      params: {
        patterns: [
          {
            urlPattern: '*://*/assets/*',
            resourceType: 'Script',
            requestStage: 'Request',
          },
        ],
      },
    },
    {
      method: 'Fetch.failRequest',
      params: {
        requestId: 'script-1',
        errorReason: 'BlockedByClient',
      },
    },
    {
      method: 'Fetch.continueRequest',
      params: {
        requestId: 'image-1',
      },
    },
  ])
})

test('CdpBrowserPageDriver fulfills matching URL patterns through the CDP Fetch domain', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const listeners = new Map<string, (params: unknown) => void>()
  const transport: CdpBrowserPageDriverTransport = {
    send: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>
    ): Promise<T> => {
      calls.push({ method, params })
      return {} as T
    },
    onEvent: (method, listener) => {
      listeners.set(method, listener as (params: unknown) => void)
      return () => listeners.delete(method)
    },
  }
  const driver = new CdpBrowserPageDriver({
    transport,
    initialUrl: 'https://example.com/account',
  })

  calls.splice(0, calls.length)
  const result = await driver.configureNetwork({
    mockResponses: [
      {
        urlPattern: '*://*/api/users',
        status: 201,
        contentType: 'application/json',
        body: '{"users":[]}',
        headers: {
          'X-Mocked': 'yes',
        },
      },
    ],
  } as Parameters<typeof driver.configureNetwork>[0])
  listeners.get('Fetch.requestPaused')?.({
    requestId: 'mock-1',
    request: {
      url: 'https://example.com/api/users',
    },
  })
  await Promise.resolve()

  assert.deepEqual(result, {
    offline: false,
    extraHTTPHeaders: {},
    blockedURLPatterns: [],
    blockedResourceTypes: [],
    mockResponses: [
      {
        urlPattern: '*://*/api/users',
        status: 201,
        contentType: 'application/json',
        body: '{"users":[]}',
        headers: {
          'X-Mocked': 'yes',
        },
      },
    ],
  })
  assert.deepEqual(calls, [
    {
      method: 'Fetch.enable',
      params: {
        patterns: [
          {
            urlPattern: '*://*/api/users',
            requestStage: 'Request',
          },
        ],
      },
    },
    {
      method: 'Fetch.fulfillRequest',
      params: {
        requestId: 'mock-1',
        responseCode: 201,
        responseHeaders: [
          { name: 'content-type', value: 'application/json' },
          { name: 'X-Mocked', value: 'yes' },
        ],
        body: Buffer.from('{"users":[]}', 'utf8').toString('base64'),
      },
    },
  ])
})

test('CdpBrowserPageDriver connects from a CDP WebSocket URL', async () => {
  const socket = new FakeCdpSocket()
  const pending = CdpBrowserPageDriver.connect('ws://127.0.0.1:9222/devtools/page/1', {
    createSocket: () => socket,
    timeoutMs: 1000,
  })

  socket.emitOpen()
  await Promise.resolve()
  assert.match(socket.sentMessages[3] ?? '', /Runtime\.runIfWaitingForDebugger/)
  socket.emitMessage({
    id: 1,
    result: {},
  })
  socket.emitMessage({
    id: 2,
    result: {},
  })
  socket.emitMessage({
    id: 3,
    result: {},
  })
  socket.emitMessage({
    id: 4,
    result: {},
  })
  const driver = await pending
  const state = driver.refreshPageState()
  socket.emitMessage({
    id: 5,
    result: {
      result: {
        type: 'object',
        value: {
          url: 'https://example.com/',
          title: 'Example',
        },
      },
    },
  })

  assert.deepEqual(await state, {
    url: 'https://example.com/',
    title: 'Example',
  })
})
