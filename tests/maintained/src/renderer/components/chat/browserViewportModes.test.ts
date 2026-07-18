import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  BrowserViewportByMode,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
  shouldCollapseBrowserHeaderActions,
} from '../../../../../../src/renderer/src/components/chat/browser/chrome/browserViewportModes'

void describe('browser viewport modes', () => {
  void test('chooses a useful initial mode from the visible browser width', () => {
    assert.equal(resolveDefaultBrowserViewportMode(767), 'mobile')
    assert.equal(resolveDefaultBrowserViewportMode(768), 'desktop')
  })

  void test('maps PC and H5 modes to stable CSS viewport presets', () => {
    assert.deepEqual(BrowserViewportByMode.desktop, { width: 1440, height: 900 })
    assert.deepEqual(BrowserViewportByMode.mobile, { width: 390, height: 844 })
  })

  void test('preserves model-defined viewport state while deriving the next toggle direction', () => {
    assert.equal(resolveBrowserViewportMode({ width: 1280, height: 720 }), 'desktop')
    assert.equal(resolveBrowserViewportMode({ width: 430, height: 932 }), 'mobile')
  })

  void test('collapses secondary browser actions only when toolbar width is constrained', () => {
    assert.equal(shouldCollapseBrowserHeaderActions(679), true)
    assert.equal(shouldCollapseBrowserHeaderActions(680), false)
    assert.equal(shouldCollapseBrowserHeaderActions(0), false)
  })
})
