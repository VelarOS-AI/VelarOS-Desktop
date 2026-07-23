import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveBrowserViewModeForViewport,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
  resolveBrowserViewModeViewport,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/browser/chrome/browserViewportModes'
import {
  BrowserViewportResolutionPresets,
  normalizeBrowserViewportResolution,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/browser/chrome/browserViewportResolutions'
import {
  computeBrowserViewportPresentation,
  resolveBrowserScrollbarLayoutThickness,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/browser/workspace/browserViewportPresentation'
import {
  resolveDraggedBrowserViewport,
  resolveKeyboardResizedBrowserViewport,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/browser/workspace/browserViewportResize'
import { resolveBrowserViewportIntentRestore } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/browser/browserViewportIntent'

void describe('browser viewport modes', () => {
  void test('chooses a useful initial mode from the visible browser width', () => {
    assert.equal(resolveDefaultBrowserViewportMode(767), 'mobile')
    assert.equal(resolveDefaultBrowserViewportMode(768), 'desktop')
  })

  void test('maps PC and H5 modes to layout widths while following the browser aspect ratio', () => {
    assert.deepEqual(resolveBrowserViewModeViewport('desktop', { width: 808, height: 1120 }), {
      width: 1440,
      height: 1996,
    })
    assert.deepEqual(resolveBrowserViewModeViewport('mobile', { width: 808, height: 1120 }), {
      width: 390,
      height: 540,
    })
    assert.equal(
      resolveBrowserViewModeForViewport(
        { width: 1440, height: 1996 },
        { width: 808, height: 1120 }
      ),
      'desktop'
    )
    assert.equal(
      resolveBrowserViewModeForViewport({ width: 1440, height: 900 }, { width: 808, height: 1120 }),
      null
    )
  })

  void test('preserves model-defined viewport state while deriving the next toggle direction', () => {
    assert.equal(resolveBrowserViewportMode({ width: 1280, height: 720 }), 'desktop')
    assert.equal(resolveBrowserViewportMode({ width: 430, height: 932 }), 'mobile')
  })

  void test('keeps browser modes full-width while containing explicit resolution canvases', () => {
    const browserMode = computeBrowserViewportPresentation(
      { width: 808, height: 1120 },
      { width: 390, height: 540 },
      false,
      true
    )
    const resolutionMode = computeBrowserViewportPresentation(
      { width: 808, height: 1120 },
      { width: 390, height: 844 },
      false
    )

    assert.equal(browserMode.displayScale * browserMode.layoutWidth, 808.0000000000001)
    assert.equal(resolutionMode.displayScale, 1)
  })

  void test('keeps the mobile page scrollbar visually thin after full-width scaling', () => {
    assert.equal(resolveBrowserScrollbarLayoutThickness(3), 2)
    assert.equal(resolveBrowserScrollbarLayoutThickness(0.5), 8)
    assert.equal(resolveBrowserScrollbarLayoutThickness(0), 6)
  })

  void test('offers stable resolution presets and clamps custom dimensions', () => {
    assert.deepEqual(
      BrowserViewportResolutionPresets.map(({ width, height }) => [width, height]),
      [
        [1920, 1080],
        [1512, 982],
        [1440, 900],
        [1366, 768],
        [820, 1180],
        [834, 1194],
        [430, 932],
        [390, 844],
        [412, 915],
        [360, 800],
      ]
    )
    assert.deepEqual(normalizeBrowserViewportResolution({ width: 120, height: 9999 }), {
      width: 320,
      height: 2160,
    })
  })

  void test('resizes viewport width and height from edges in CSS-pixel space', () => {
    const drag = {
      direction: 'se' as const,
      displayScale: 0.5,
      pointerId: 1,
      startViewport: { width: 1280, height: 720 },
      startX: 100,
      startY: 100,
      viewport: { width: 1280, height: 720 },
    }

    assert.deepEqual(resolveDraggedBrowserViewport(drag, 120, 110), {
      width: 1360,
      height: 760,
    })
    assert.deepEqual(
      resolveKeyboardResizedBrowserViewport({ width: 390, height: 844 }, 'ArrowRight', 10),
      { width: 400, height: 844 }
    )
  })

  void test('replays the current viewport intent when a recreated WebView loses it', () => {
    const desktopViewport = { width: 1440, height: 1996 }

    assert.deepEqual(resolveBrowserViewportIntentRestore(null, desktopViewport), desktopViewport)
    assert.equal(
      resolveBrowserViewportIntentRestore({ width: 1440, height: 1996 }, desktopViewport),
      null
    )
    assert.equal(resolveBrowserViewportIntentRestore(null, null), null)
  })
})
