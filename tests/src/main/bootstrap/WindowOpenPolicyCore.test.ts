import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveInternalPopoutWindowKind,
  selectHookTargetWindow,
  type VelarWindowIdentity,
} from '../../../../src/main/domain/rules/WindowPolicy'
import {
  BrowserArtifactsWindowFrameName,
  BrowserChatPopoutWindowFrameName,
  BrowserUserScriptsWindowFrameName,
  ChatCommandConsoleWindowFrameName,
} from '../../../../src/shared/constants/windows'

void describe('internal popout window policy', () => {
  void test('allows the linked chat popout, the command console and browser panels on about:blank', () => {
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: BrowserChatPopoutWindowFrameName,
        url: 'about:blank',
      }),
      'linked-chat'
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: ChatCommandConsoleWindowFrameName,
        url: 'about:blank',
      }),
      'command-console'
    )
    for (const frameName of [BrowserArtifactsWindowFrameName, BrowserUserScriptsWindowFrameName])
      assert.equal(
        resolveInternalPopoutWindowKind({ frameName, url: 'about:blank' }),
        'browser-panel'
      )
  })

  void test('rejects unknown names and URL spoofing', () => {
    assert.equal(
      resolveInternalPopoutWindowKind({ frameName: 'unknown', url: 'about:blank' }),
      null
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: ChatCommandConsoleWindowFrameName,
        url: 'https://example.com',
      }),
      null
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: `${BrowserChatPopoutWindowFrameName}:labs.fiction`,
        url: 'about:blank',
      }),
      null
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: BrowserChatPopoutWindowFrameName,
        url: 'https://example.com',
      }),
      null
    )
  })
})

void test('Hook commands require a registered main window even when preview windows remain', () => {
  const preview = { identity: { kind: 'browser-preview' } as VelarWindowIdentity }
  const untagged = { identity: null }
  const main = { identity: { kind: 'main' } as VelarWindowIdentity }
  const identityOf = (window: { identity: VelarWindowIdentity | null }) => window.identity
  assert.equal(selectHookTargetWindow({ windows: [preview, untagged, main], identityOf }), main)
  assert.equal(selectHookTargetWindow({ windows: [preview, untagged], identityOf }), null)
  assert.equal(selectHookTargetWindow({ windows: [], identityOf }), null)
})
