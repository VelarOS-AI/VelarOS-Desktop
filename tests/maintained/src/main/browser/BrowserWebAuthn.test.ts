import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'

import type electron from 'electron'

import { BrowserDiagnosticsRecorder } from '../../../../../packages/browser-runtime/src/BrowserDiagnosticsRecorder'
import { BrowserPageWaiter } from '../../../../../packages/browser-runtime/src/BrowserPageWaiter'
import { BrowserSessionManager } from '../../../../../packages/browser-runtime/src/BrowserSessionManager'

class FakeElectronSession extends EventEmitter {}

class FakeWebContents extends EventEmitter {
  constructor(
    public readonly id: number,
    public readonly session: FakeElectronSession,
    private currentUrl: string
  ) {
    super()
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

void test('selects a WebAuthn account through the host and unregisters on dispose', async () => {
  const electronSession = new FakeElectronSession()
  const manager = new BrowserSessionManager({
    diagnostics: new BrowserDiagnosticsRecorder(),
    pageWaiter: new BrowserPageWaiter(),
    normalizeUrl: (url) => url,
    callbacks: {
      selectWebAuthnAccount: async (request) => {
        assert.equal(request.relyingPartyId, 'accounts.example.com')
        assert.deepEqual(
          request.accounts.map((account) => account.credentialId),
          ['credential-a', 'credential-b']
        )
        return 'credential-b'
      },
    },
  })
  const webContents = new FakeWebContents(1, electronSession, 'https://accounts.example.com')
  manager.attachWebContents('browser-session', webContents as unknown as electron.WebContents)

  const selected = new Promise<LooseOptional<string>>((resolve) => {
    electronSession.emit(
      'select-webauthn-account',
      {} as electron.Event,
      {
        relyingPartyId: 'accounts.example.com',
        accounts: [
          { credentialId: 'credential-a', displayName: 'Alice' },
          { credentialId: 'credential-b', displayName: 'Bob' },
        ],
        frame: null,
      } satisfies electron.SelectWebauthnAccountDetails,
      resolve
    )
  })

  assert.equal(await selected, 'credential-b')
  assert.equal(electronSession.listenerCount('select-webauthn-account'), 1)

  manager.dispose()
  assert.equal(electronSession.listenerCount('select-webauthn-account'), 0)
})

void test('automatically selects a sole WebAuthn credential', async () => {
  const electronSession = new FakeElectronSession()
  let selectorCalled = false
  const manager = new BrowserSessionManager({
    diagnostics: new BrowserDiagnosticsRecorder(),
    pageWaiter: new BrowserPageWaiter(),
    normalizeUrl: (url) => url,
    callbacks: {
      selectWebAuthnAccount: async () => {
        selectorCalled = true
        return null
      },
    },
  })
  const webContents = new FakeWebContents(2, electronSession, 'https://accounts.example.com')
  manager.attachWebContents('browser-session', webContents as unknown as electron.WebContents)

  const selected = new Promise<LooseOptional<string>>((resolve) => {
    electronSession.emit(
      'select-webauthn-account',
      {} as electron.Event,
      {
        relyingPartyId: 'accounts.example.com',
        accounts: [{ credentialId: 'credential-a', displayName: 'Alice' }],
        frame: null,
      } satisfies electron.SelectWebauthnAccountDetails,
      resolve
    )
  })

  assert.equal(await selected, 'credential-a')
  assert.equal(selectorCalled, false)
  manager.dispose()
})
