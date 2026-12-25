import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock, test } from 'bun:test'

import { SharedBrowserPartition } from '@shared/browser/browserPartition'

const created: TestWindow[] = []
let loadFailure: Nullable<Error> = null
let navigationFailure: Nullable<Error> = null
let shuttingDown = false
let blockUnload = false
let quitRequests = 0
const PrimaryDisplay = { id: 1, workArea: { x: 0, y: 0, width: 2300, height: 1000 } }
let displays = [PrimaryDisplay]
const guests: TestGuest[] = []
const externalUrls: string[] = []
let guestAttachment: Nullable<{ entered(): void; ready: Promise<void> }> = null

class TestGuest extends EventEmitter {
  public readonly id = 10_000 + guests.length
  private destroyed = false

  constructor(public readonly preferences: Electron.WebPreferences) {
    super()
    guests.push(this)
  }
  public isDestroyed(): boolean {
    return this.destroyed
  }
  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }
  public close(): void {
    this.destroy()
  }
}

class TestWindow extends EventEmitter {
  public handleOpen?: Parameters<Electron.WebContents['setWindowOpenHandler']>[0]
  public readonly id: number
  public readonly webContents: EventEmitter & {
    id: number
    executeJavaScript(expression: string): Promise<void>
    setWindowOpenHandler: Electron.WebContents['setWindowOpenHandler']
  }
  public guest: Nullable<TestGuest> = null
  public focusCount = 0
  public readonly expressions: string[] = []
  private destroyed = false
  private visible = false

  public constructor(private readonly options: Electron.BrowserWindowConstructorOptions) {
    super()
    this.id = created.length + 1
    this.webContents = Object.assign(new EventEmitter(), {
      id: this.id,
      executeJavaScript: async (expression: string): Promise<void> => {
        if (navigationFailure) throw navigationFailure
        this.expressions.push(expression)
      },
      setWindowOpenHandler: (handler: NonNullable<TestWindow['handleOpen']>): void => {
        this.handleOpen = handler
      },
    })
    created.push(this)
  }

  public static getAllWindows(): TestWindow[] {
    return created.filter((window) => !window.isDestroyed())
  }
  public async loadFile(): Promise<void> {
    await this.loadRenderer()
  }
  public async loadURL(): Promise<void> {
    await this.loadRenderer()
  }
  private async loadRenderer(): Promise<void> {
    if (loadFailure) throw loadFailure
    if (!this.options.webPreferences?.webviewTag) return
    if (guestAttachment) {
      guestAttachment.entered()
      await guestAttachment.ready
    }
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    const preferences: Electron.WebPreferences = {
      preload: 'untrusted.js',
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
      backgroundThrottling: true,
    }
    this.webContents.emit('will-attach-webview', event, preferences, {
      src: 'about:blank',
      partition: SharedBrowserPartition,
    })
    if (event.defaultPrevented) return
    this.guest = new TestGuest(preferences)
    this.webContents.emit('did-attach-webview', {}, this.guest)
  }
  public isDestroyed(): boolean {
    return this.destroyed
  }
  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.guest?.destroy()
    this.emit('closed')
  }
  public close(): void {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    this.emit('close', event)
    if (event.defaultPrevented) return
    if (blockUnload) {
      this.webContents.emit('will-prevent-unload', event)
      if (!event.defaultPrevented) return
    }
    this.destroy()
  }
  public isMinimized(): boolean {
    return false
  }
  public isVisible(): boolean {
    return this.visible
  }
  public show(): void {
    this.visible = true
  }
  public hide(): void {
    this.visible = false
    this.emit('hide')
  }
  public getContentSize(): number[] {
    return [1280, 800]
  }
  public showInactive(): void {
    this.visible = true
  }
  public focus(): void {
    this.focusCount++
  }
  public getBounds(): Electron.Rectangle {
    return {
      x: this.options.x ?? 0,
      y: this.options.y ?? 0,
      width: this.options.width ?? 1280,
      height: this.options.height ?? 820,
    }
  }
  public setPosition(x: number, y: number): void {
    this.options.x = x
    this.options.y = y
  }
  public setAlwaysOnTop(): void {}
  public isAlwaysOnTop(): boolean {
    return !!this.options.alwaysOnTop
  }
  public isMovable(): boolean {
    return true
  }
  public isResizable(): boolean {
    return true
  }
  public moveTop(): void {}
  public setBackgroundColor(): void {}
  public setWindowButtonVisibility(): void {}
  public setVibrancy(): void {}
}

void mock.module('@electron-toolkit/utils', () => ({ is: { dev: true } }))
void mock.module('electron', () => ({
  app: {
    isPackaged: false,
    getLocale: () => 'en-US',
    getAppMetrics: () => [],
    quit: () => {
      quitRequests++
    },
  },
  BrowserWindow: TestWindow,
  nativeImage: { createFromPath: () => ({}) },
  screen: {
    getPrimaryDisplay: () => displays[0],
    getDisplayMatching: ({ x }: Electron.Rectangle) =>
      displays.find(({ workArea }) => x >= workArea.x && x < workArea.x + workArea.width) ??
      displays[0],
  },
  shell: {
    openExternal: async (url: string) => {
      externalUrls.push(url)
    },
  },
  dialog: {},
  ipcMain: {},
}))
for (const name of ['velaros-icon.png', 'velaros-icon-dev.png']) {
  const path = resolve(import.meta.dirname, '../../../../../src/renderer/public', name)
  void mock.module(`${path}?asset`, () => ({ default: path }))
}
const { WindowManager } = await import('@main/adapters/windows/WindowManager')

function fixture(): InstanceType<typeof WindowManager> {
  for (const window of created) window.destroy()
  created.length = 0
  guests.length = 0
  externalUrls.length = 0
  guestAttachment = null
  loadFailure = null
  navigationFailure = null
  shuttingDown = false
  blockUnload = false
  quitRequests = 0
  displays = [PrimaryDisplay]
  return new WindowManager({ canOpenWindows: () => true, isShuttingDown: () => shuttingDown })
}

async function closeRemainingWindows(manager: InstanceType<typeof WindowManager>): Promise<void> {
  shuttingDown = true
  await manager.closeAllWindows()
}

test('closing browser windows during page creation rejects pending work while Desktop still opens system links', async () => {
  const manager = fixture()
  await manager.createMainWindow()
  const entered = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  guestAttachment = { entered: entered.resolve, ready: ready.promise }
  const showing = manager.browserPages.show('pending')
  const panel = manager.browserPages.showPanel('pending', 'artifacts')
  await entered.promise
  const closing = manager.browserPages.closeAll()
  assert.equal(created[1]!.isDestroyed(), true)
  ready.resolve()
  await Promise.all([
    closing,
    assert.rejects(showing, { code: 'CLOSED' }),
    assert.rejects(panel, { code: 'CLOSED' }),
  ])
  assert.equal(guests.length, 0)
  const url = 'https://example.com/help'
  const response = created[0]!.handleOpen!({
    url,
    frameName: '_blank',
    features: '',
    disposition: 'new-window',
    referrer: { url: '', policy: 'default' },
  })
  assert.equal(response.action, 'deny')
  assert.deepEqual(externalUrls, [url])
  assert.deepEqual(TestWindow.getAllWindows(), [created[0]])
  await closeRemainingWindows(manager)
})

test('the browser centers on Desktop on its display when first opened', async () => {
  const manager = fixture()
  displays = [PrimaryDisplay, { id: 2, workArea: { x: -1920, y: 40, width: 1920, height: 1000 } }]
  await manager.createMainWindow()
  created[0]!.setPosition(-1740, 100)
  assert.equal(await manager.browserPages.toggle('session'), true)
  const browser = created[1]!
  const page = manager.browserPages.get('session')?.webContents
  assert.deepEqual(browser.getBounds(), { x: -1540, y: 190, width: 880, height: 640 })
  browser.setPosition(-1500, 200)
  assert.equal(await manager.browserPages.toggle('session'), false)
  assert.equal(browser.isVisible(), false)
  assert.equal(browser.isDestroyed(), false)
  assert.equal(await manager.browserPages.toggle('session'), true)
  assert.equal(manager.browserPages.get('session')?.webContents, page)
  assert.deepEqual(browser.getBounds(), { x: -1500, y: 200, width: 880, height: 640 })
  await closeRemainingWindows(manager)
})

test('stopping the browser also waits for a guest already closing as its session leaves', async () => {
  const manager = fixture()
  await manager.browserPages.show('leaving')
  const window = created[0]!
  const guest = window.guest!
  // Electron 的宿主窗口可先发出 closed，网页稍后才发出 destroyed。
  window.guest = null
  const leaving = manager.browserPages.close('leaving')
  assert.equal(window.isDestroyed(), true)
  assert.equal(guest.isDestroyed(), false)
  let stopped = false
  const closing = manager.browserPages.closeAll().then(() => {
    stopped = true
  })
  try {
    await new Promise<void>((done) => setImmediate(done))
    assert.equal(stopped, false)
  } finally {
    guest.destroy()
    await Promise.all([leaving, closing])
    await closeRemainingWindows(manager)
  }
  assert.equal(stopped, true)
})

test('a failed main-window load releases registration so the next focus creates a usable window', async () => {
  const manager = fixture()
  loadFailure = new Error('renderer entry is unavailable')
  await assert.rejects(manager.createMainWindow(), loadFailure)
  assert.equal(created[0]!.isDestroyed(), true)
  loadFailure = null
  await manager.focusMainWindow()
  assert.equal(created.length, 2)
  assert.equal(created[1]!.isDestroyed(), false)
  assert.equal(created[1]!.focusCount, 1)
  await closeRemainingWindows(manager)
})

test('browser ownership waits for the attached guest, load failures create none, and hiding preserves the page', async () => {
  const manager = fixture()
  loadFailure = new Error('browser renderer entry is unavailable')
  await assert.rejects(manager.browserPages.show('browser-session'), loadFailure)
  assert.equal(created[0]!.isDestroyed(), true)
  assert.equal(guests.length, 0)
  assert.equal(manager.browserPages.get('browser-session'), null)
  loadFailure = null
  const entered = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  guestAttachment = { entered: () => entered.resolve(), ready: ready.promise }
  const showing = Promise.all([
    manager.browserPages.show('browser-session'),
    manager.browserPages.show('browser-session'),
  ])
  await entered.promise
  let pageReady = false
  const ensuring = manager.browserPages.ensure('browser-session').then((contents) => {
    pageReady = true
    return contents
  })
  try {
    assert.equal(manager.browserPages.get('browser-session'), null)
    await Promise.resolve()
    assert.equal(pageReady, false)
  } finally {
    ready.resolve()
  }
  const [, ensured] = await Promise.all([showing, ensuring])
  assert.equal(created.length, 2)
  assert.equal(guests.length, 1)
  const page = manager.browserPages.get('browser-session')!
  assert.equal(page.visible, true)
  assert.equal(page.webContents, guests[0])
  assert.equal(ensured, guests[0])
  assert.deepEqual(guests[0]!.preferences, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    backgroundThrottling: false,
  })
  created[1]!.close()
  assert.equal(created[1]!.isDestroyed(), false)
  assert.equal(manager.browserPages.get('browser-session')!.visible, false)
  assert.equal(guests[0]!.isDestroyed(), false)
  await manager.browserPages.show('browser-session')
  assert.equal(manager.browserPages.get('browser-session')!.webContents, page.webContents)
  assert.equal(created.length, 2)
  assert.equal(guests.length, 1)
  await manager.browserPages.close('browser-session')
  assert.equal(guests[0]!.isDestroyed(), true)
  assert.equal(manager.browserPages.get('browser-session'), null)
  await closeRemainingWindows(manager)
})

test('browser panels reuse separate windows and close with their product session', async () => {
  const manager = fixture()
  await manager.browserPages.show('browser-session')
  const page = manager.browserPages.get('browser-session')!.webContents
  await Promise.all([
    manager.browserPages.showPanel('browser-session', 'scripts'),
    manager.browserPages.showPanel('browser-session', 'scripts'),
  ])
  assert.equal(created.length, 2)
  assert.equal(created[1]!.guest, null)
  assert.equal(created[1]!.focusCount, 2)
  await manager.browserPages.showPanel('browser-session', 'artifacts')
  assert.equal(created.length, 3)
  assert.equal(created[2]!.guest, null)
  assert.equal(guests.length, 1)
  assert.equal(manager.browserPages.get('browser-session')!.webContents, page)
  await manager.browserPages.close('browser-session')
  assert.equal(
    created.every((window) => window.isDestroyed()),
    true
  )
  assert.equal(page.isDestroyed(), true)
  await closeRemainingWindows(manager)
})

test('MCP 在切换页面和窗口前置之前分别复核授权', async () => {
  const manager = fixture()
  await manager.createMainWindow()
  const revoked = new Error('revoked')
  const deny = () => {
    throw revoked
  }
  await assert.rejects(manager.focusMainWindowAtPagePath('/chat', deny), revoked)
  assert.deepEqual(created[0]!.expressions, [])
  let checks = 0
  await assert.rejects(
    manager.focusMainWindowAtPagePath('/settings', () => {
      if (++checks === 2) deny()
    }),
    revoked
  )
  assert.deepEqual(created[0]!.expressions, ['window.location.hash = "/settings"'])
  assert.equal(created[0]!.focusCount, 0)
  await closeRemainingWindows(manager)
})

test('navigation failure reaches the caller without reporting a focused page', async () => {
  const manager = fixture()
  await manager.createMainWindow()
  navigationFailure = new Error('renderer navigation failed')
  await assert.rejects(manager.focusMainWindowAtPagePath('/archive'), navigationFailure)
  assert.equal(created[0]!.focusCount, 0)
  navigationFailure = null
  await manager.focusMainWindowAtPagePath('/archive')
  assert.equal(created[0]!.focusCount, 1)
  assert.deepEqual(created[0]!.expressions, ['window.location.hash = "/archive"'])
  await closeRemainingWindows(manager)
})

test('ordinary main close keeps platform policy; application quit ignores unload veto and removes receipt listeners', async () => {
  const manager = fixture()
  let window = await manager.createMainWindow()
  window.close()
  if (process.platform === 'darwin') {
    assert.equal(quitRequests, 0)
    assert.equal(window.isDestroyed(), true)
    window = await manager.createMainWindow()
  } else {
    assert.equal(quitRequests, 1)
    assert.equal(window.isDestroyed(), false)
  }
  shuttingDown = true
  blockUnload = true
  await manager.requestMainWindowClose()
  assert.equal(window.isDestroyed(), true)
  assert.equal(window.webContents.listenerCount('will-prevent-unload'), 0)
  await manager.requestMainWindowClose()
  blockUnload = false
})
