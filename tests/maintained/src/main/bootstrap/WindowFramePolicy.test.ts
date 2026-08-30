import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveManagedWindowFrameOptions } from '../../../../../src/main/bootstrap/WindowFramePolicy'

void describe('managed window frame policy', () => {
  void test('uses the macOS traffic-light inset only on macOS', () => {
    assert.deepEqual(resolveManagedWindowFrameOptions('darwin'), {
      titleBarStyle: 'hiddenInset',
    })
  })

  void test('keeps native title bars without a persistent second menu bar elsewhere', () => {
    const expected = { autoHideMenuBar: true }
    assert.deepEqual(resolveManagedWindowFrameOptions('win32'), expected)
    assert.deepEqual(resolveManagedWindowFrameOptions('linux'), expected)
    assert.deepEqual(resolveManagedWindowFrameOptions('other'), expected)
  })
})
