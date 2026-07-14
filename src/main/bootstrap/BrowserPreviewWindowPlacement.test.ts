import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  BrowserPreviewWindowChromeHeight,
  BrowserPreviewWindowDefaultSize,
  computeBrowserPreviewWindowBounds,
  computeBrowserPreviewWindowMinimumSize,
  fitBrowserPreviewWindowToAspectRatio,
} from './BrowserPreviewWindowPlacement'

void describe('browser preview window placement', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 }

  void test('cascades new windows up and left from the bottom-right corner', () => {
    const first = computeBrowserPreviewWindowBounds(workArea, 0)
    const second = computeBrowserPreviewWindowBounds(workArea, 1)

    assert.deepEqual(BrowserPreviewWindowDefaultSize, { width: 320, height: 180 })
    assert.equal(second.x, first.x - 24)
    assert.equal(second.y, first.y - 24)
    assert.equal(second.width, first.width)
    assert.equal(second.height, first.height)
    assert.deepEqual(
      { width: first.width, height: first.height },
      BrowserPreviewWindowDefaultSize
    )
  })

  void test('locks the visible page area to the captured browser ratio', () => {
    const bounds = computeBrowserPreviewWindowBounds(workArea, 0)
    const fitted = fitBrowserPreviewWindowToAspectRatio({
      bounds,
      workArea,
      aspectRatio: 16 / 9,
    })

    assert.ok(
      Math.abs((fitted.height - BrowserPreviewWindowChromeHeight) / fitted.width - 9 / 16) < 0.01
    )
  })

  void test('fits a mobile viewport inside the available display', () => {
    const fitted = fitBrowserPreviewWindowToAspectRatio({
      bounds: computeBrowserPreviewWindowBounds(workArea, 2),
      workArea,
      aspectRatio: 390 / 844,
    })

    assert.ok(fitted.y >= workArea.y)
    assert.ok(fitted.y + fitted.height <= workArea.y + workArea.height)
    assert.ok(fitted.width < fitted.height)
  })

  for (const [label, aspectRatio] of [
    ['extremely tall', 320 / 2160],
    ['extremely wide', 3840 / 240],
  ] as const) {
    void test(`preserves an ${label} viewport ratio without leaving the display`, () => {
      const fitted = fitBrowserPreviewWindowToAspectRatio({
        bounds: computeBrowserPreviewWindowBounds(workArea, 3),
        workArea,
        aspectRatio,
      })
      const minimumSize = computeBrowserPreviewWindowMinimumSize({ workArea, aspectRatio })
      const fittedPageRatio = fitted.width / (fitted.height - BrowserPreviewWindowChromeHeight)

      assert.ok(Math.abs(fittedPageRatio - aspectRatio) < 0.03)
      assert.ok(fitted.x >= workArea.x)
      assert.ok(fitted.y >= workArea.y)
      assert.ok(fitted.x + fitted.width <= workArea.x + workArea.width)
      assert.ok(fitted.y + fitted.height <= workArea.y + workArea.height)
      assert.ok(fitted.width >= minimumSize.width)
      assert.ok(fitted.height >= minimumSize.height)
    })
  }
})
