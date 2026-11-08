import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'

import { mock, test } from 'bun:test'

const created: TestWindow[] = []
let loadFailure: Nullable<Error> = null
let navigationFailure: Nullable<Error> = null
let shuttingDown = false
let blockUnload = false
let quitRequests = 0
const workArea = { x: 0, y: 0, width: 1920, height: 1080 }

class TestWindow extends EventEmitter {
  public readonly id: number
  public readonly webContents: EventEmitter & {
    id: number
    executeJavaScript(expression: string): Promise<void>
    setWindowOpenHandler(): void
  }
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
      setWindowOpenHandler: (): void => {},
    })
    created.push(this)
  }

  public static getAllWindows(): TestWindow[] {
    return created.filter((window) => !window.isDestroyed())
  }
  public async loadFile(): Promise<void> {
    if (loadFailure) throw loadFailure
  }
  public async loadURL(): Promise<void> {
    if (loadFailure) throw loadFailure
  }
  public isDestroyed(): boolean {
    return this.destroyed
  }
  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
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
      return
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
    getDisplayMatching: () => ({ workArea }),
    getDisplayNearestPoint: () => ({ workArea }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  shell: {},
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
  loadFailure = null
  navigationFailure = null
  shuttingDown = false
  blockUnload = false
  quitRequests = 0
  return new WindowManager({ canOpenWindows: () => true, isShuttingDown: () => shuttingDown })
}

async function closeRemainingWindows(manager: InstanceType<typeof WindowManager>): Promise<void> {
  shuttingDown = true
  await manager.closeAllWindows()
}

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

test('a failed preview load is destroyed and the same runtime identity can be opened again', async () => {
  const manager = fixture()
  const request = {
    target: { sessionId: 'browser-session', title: 'Browser', locale: 'en-US' as const },
  }
  loadFailure = new Error('preview renderer entry is unavailable')
  await assert.rejects(manager.showBrowserPreviewWindow(request), loadFailure)
  assert.equal(created[0]!.isDestroyed(), true)
  loadFailure = null
  const opened = await manager.showBrowserPreviewWindow(request)
  assert.equal(created.length, 2)
  assert.equal(opened.windowId, created[1]!.id)
  assert.equal(opened.visible, true)
  const reused = await manager.showBrowserPreviewWindow({
    target: { ...request.target, browserScopeId: 'browser-session' },
  })
  assert.equal(reused.windowId, opened.windowId)
  assert.equal(created.length, 2)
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

test('ordinary main close keeps platform policy; quit veto leaves the window open and retry removes receipt listeners', async () => {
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
  assert.equal(await manager.requestMainWindowClose(), false)
  assert.equal(window.isDestroyed(), false)
  assert.equal(window.webContents.listenerCount('will-prevent-unload'), 0)
  blockUnload = false
  assert.equal(await manager.requestMainWindowClose(), true)
  assert.equal(window.isDestroyed(), true)
  assert.equal(window.webContents.listenerCount('will-prevent-unload'), 0)
  assert.equal(await manager.requestMainWindowClose(), true)
})
