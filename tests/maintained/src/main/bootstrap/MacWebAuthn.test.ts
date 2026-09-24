import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type electron from 'electron'

import {
  configureMacWebAuthn,
  MacWebAuthnKeychainAccessGroup,
} from '../../../../../src/main/platform/infrastructure/native/PermissionsWebAuthn'

type MacWebAuthnTestApp = Pick<electron.App, 'configureWebAuthn' | 'isPackaged'>

function createApp(
  isPackaged: boolean,
  configureWebAuthn: MacWebAuthnTestApp['configureWebAuthn']
): MacWebAuthnTestApp {
  return { configureWebAuthn, isPackaged }
}

void describe('macOS WebAuthn platform authenticator', () => {
  void test('configures the signed packaged app with the release keychain access group', () => {
    let received: electron.ConfigureWebAuthnOptions | null = null
    const app = createApp(true, (options) => {
      received = options
    })

    assert.deepEqual(configureMacWebAuthn(app, 'darwin'), {
      enabled: true,
      reason: 'enabled',
    })
    assert.deepEqual(received, {
      touchID: { keychainAccessGroup: MacWebAuthnKeychainAccessGroup },
    })
  })

  void test('does not advertise Touch ID from an unsigned development Electron app', () => {
    let callCount = 0
    const app = createApp(false, () => {
      callCount += 1
    })

    assert.deepEqual(configureMacWebAuthn(app, 'darwin'), {
      enabled: false,
      reason: 'unsigned-development-runtime',
    })
    assert.equal(callCount, 0)
  })

  void test('does not configure the macOS authenticator on other platforms', () => {
    let callCount = 0
    const app = createApp(true, () => {
      callCount += 1
    })

    assert.deepEqual(configureMacWebAuthn(app, 'linux'), {
      enabled: false,
      reason: 'unsupported-platform',
    })
    assert.equal(callCount, 0)
  })

  void test('reports configuration failures without crashing app startup', () => {
    const failure = new Error('missing entitlement')
    const result = configureMacWebAuthn(
      createApp(true, () => {
        throw failure
      }),
      'darwin'
    )

    assert.equal(result.enabled, false)
    assert.equal(result.reason, 'configuration-failed')
    assert.equal(result.error, failure)
  })
})
