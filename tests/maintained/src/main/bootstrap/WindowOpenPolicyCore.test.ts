import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveInternalPopoutWindowKind } from '../../../../../apps/desktop/src/main/bootstrap/WindowOpenPolicyCore'
import {
  BrowserChatPopoutWindowFrameName,
  ChatCommandConsoleWindowFrameName,
} from '../../../../../apps/desktop/src/shared/constants/windows'

void describe('internal popout window policy', () => {
  void test('allows only the two named about:blank portal windows', () => {
    assert.equal(
      resolveInternalPopoutWindowKind({
        frameName: BrowserChatPopoutWindowFrameName,
        url: 'about:blank',
      }),
      'browser-chat'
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
  })
})
