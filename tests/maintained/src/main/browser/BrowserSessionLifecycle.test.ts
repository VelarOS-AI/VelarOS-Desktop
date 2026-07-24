import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'

import type electron from 'electron'

// browser 簇拆仓(2026-07-24 B2)后经 file: 安装的包门面导入,不再走仓内 src 深路径。
import type { BrowserPermissionRequestHandler } from '@velaros/browser-runtime'
import {
  BrowserDiagnosticsRecorder,
  BrowserPageWaiter,
  BrowserSessionManager,
} from '@velaros/browser-runtime'

class FakeElectronSession extends EventEmitter {}

class FakeWebContents extends EventEmitter {
  private currentUrl: string

  constructor(
    public readonly id: number,
    public readonly session: FakeElectronSession,
    url: string
  ) {
    super()
    this.currentUrl = url
  }

  public getURL(): string {
    return this.currentUrl
  }

  public isDestroyed(): boolean {
    return false
  }

  public setWindowOpenHandler(): void {}

  public async loadURL(url: string): Promise<void> {
    this.currentUrl = url
  }
}

void test('keeps the browser pending-event broker reusable after the main window closes', () => {
  const electronSession = new FakeElectronSession()
  let permissionHandler: BrowserPermissionRequestHandler | null = null
  let unregisterCount = 0
  const manager = new BrowserSessionManager({
    diagnostics: new BrowserDiagnosticsRecorder(),
    pageWaiter: new BrowserPageWaiter(),
    normalizeUrl: (url) => url,
    callbacks: {
      registerPermissionRequestHandler: (_session, handler) => {
        permissionHandler = handler
        return () => {
          unregisterCount += 1
          if (permissionHandler === handler) permissionHandler = null
        }
      },
    },
  })
  const firstWebContents = new FakeWebContents(1, electronSession, 'https://first.example')

  manager.attachWebContents('first-session', firstWebContents as unknown as electron.WebContents)
  manager.closeAllSessions()

  const reopenedWebContents = new FakeWebContents(2, electronSession, 'https://reopened.example')
  manager.attachWebContents(
    'reopened-session',
    reopenedWebContents as unknown as electron.WebContents
  )

  let granted: boolean | null = null
  assert.doesNotThrow(() => {
    permissionHandler!(
      reopenedWebContents as unknown as electron.WebContents,
      'notifications',
      (value) => {
        granted = value
      },
      {} as Parameters<BrowserPermissionRequestHandler>[3]
    )
  })
  assert.equal(granted, null)
  assert.deepEqual(
    manager
      .getPendingEventsBroker()
      .listPendingEvents('reopened-session')
      .map((event) => event.kind),
    ['permission']
  )

  manager.closeAllSessions()
  assert.equal(granted, false)
  assert.deepEqual(manager.getPendingEventsBroker().listPendingEvents('reopened-session'), [])

  manager.dispose()
  assert.equal(unregisterCount, 1)
  assert.equal(permissionHandler, null)
})
