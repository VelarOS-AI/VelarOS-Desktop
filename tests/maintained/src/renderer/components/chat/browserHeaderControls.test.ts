import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveBrowserHeaderControlAvailability } from '../../../../../../apps/desktop/src/renderer/src/components/chat/browser/chrome/browserHeaderControls.pure'

void describe('browser header controls', () => {
  void test('keeps the address input enabled on the browser home page', () => {
    assert.deepEqual(resolveBrowserHeaderControlAvailability(false, false), {
      addressDisabled: false,
      pageActionsDisabled: true,
    })
  })

  void test('temporarily disables both control groups while browser work is busy', () => {
    assert.deepEqual(resolveBrowserHeaderControlAvailability(true, true), {
      addressDisabled: true,
      pageActionsDisabled: true,
    })
  })
})
