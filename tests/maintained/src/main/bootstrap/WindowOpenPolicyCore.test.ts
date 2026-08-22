import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveInternalPopoutWindowKind } from '../../../../../src/main/bootstrap/WindowOpenPolicyCore'
import {
  BrowserChatPopoutWindowFrameName,
  ChatCommandConsoleWindowFrameName,
  createLinkedChatPopoutWindowFrameName,
} from '../../../../../src/shared/constants/windows'

void describe('internal popout window policy', () => {
  void test('allows bounded linked-chat names and the command console on about:blank', () => {
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: BrowserChatPopoutWindowFrameName,
        url: 'about:blank',
      }),
      'linked-chat'
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: createLinkedChatPopoutWindowFrameName('labs.fiction'),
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
        frameName: 'velaros-linked-chat-popout:../../escape',
        url: 'about:blank',
      }),
      null
    )
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: createLinkedChatPopoutWindowFrameName('labs.fiction'),
        url: 'https://example.com',
      }),
      null
    )
  })
})
