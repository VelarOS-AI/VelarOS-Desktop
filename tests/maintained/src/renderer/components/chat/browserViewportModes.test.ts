import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  resolveBrowserViewModeForViewport,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
  resolveBrowserViewModeViewport,
} from '@mods/browser/renderer/components/chat/browser/chrome/browserViewportModes'
import {
  BrowserViewportResolutionPresets,
  listBrowserViewportResolutionPresets,
  normalizeBrowserViewportResolution,
} from '@mods/browser/renderer/components/chat/browser/chrome/browserViewportResolutions'
import {
  computeBrowserViewportPresentation,
  resolveBrowserScrollbarLayoutThickness,
} from '@mods/browser/renderer/components/chat/browser/workspace/browserViewportPresentation'
import {
  resolveDraggedBrowserViewport,
  resolveKeyboardResizedBrowserViewport,
} from '@mods/browser/renderer/components/chat/browser/workspace/browserViewportResize'
import { resolveBrowserViewportIntentRestore } from '@mods/browser/renderer/hooks/chat/browser/browserViewportIntent'
import type { BrowserViewportWithDeviceMode } from '@mods/browser/shared/browserViewport'

void describe('browser viewport modes', () => {
  void test('chooses a useful initial mode from the visible browser width', () => {
    assert.equal(resolveDefaultBrowserViewportMode(767), 'mobile')
    assert.equal(resolveDefaultBrowserViewportMode(768), 'desktop')
  })

  void test('maps PC and H5 modes to stable viewports with explicit device semantics', () => {
    assert.deepEqual(resolveBrowserViewModeViewport('desktop'), {
      width: 1440,
      height: 900,
      mobile: false,
    })
    assert.deepEqual(resolveBrowserViewModeViewport('mobile'), {
      width: 390,
      height: 844,
      mobile: true,
    })
    assert.equal(resolveBrowserViewModeForViewport({ width: 1440, height: 900 }), 'desktop')
    assert.equal(
      resolveBrowserViewModeForViewport({
        width: 390,
        height: 844,
        mobile: true,
      } as BrowserViewportWithDeviceMode),
      'mobile'
    )
    assert.equal(
      resolveBrowserViewModeForViewport({
        width: 390,
        height: 844,
        mobile: false,
      } as BrowserViewportWithDeviceMode),
      null
    )
  })

  void test('uses an explicit device mode before falling back to viewport width', () => {
    assert.equal(resolveBrowserViewportMode({ width: 1280, height: 720 }), 'desktop')
    assert.equal(resolveBrowserViewportMode({ width: 430, height: 932 }), 'mobile')
    assert.equal(
      resolveBrowserViewportMode({
        width: 1440,
        height: 900,
        mobile: true,
      } as BrowserViewportWithDeviceMode),
      'mobile'
    )
    assert.equal(
      resolveBrowserViewportMode({
        width: 390,
        height: 844,
        mobile: false,
      } as BrowserViewportWithDeviceMode),
      'desktop'
    )
  })

  void test('centers fixed viewports and never scales them above their requested resolution', () => {
    const mobilePresentation = computeBrowserViewportPresentation(
      { width: 808, height: 1120 },
      { width: 390, height: 844 },
      false
    )
    const desktopPresentation = computeBrowserViewportPresentation(
      { width: 808, height: 1120 },
      { width: 1440, height: 900 },
      false
    )

    assert.equal(mobilePresentation.displayScale, 1)
    assert.equal(mobilePresentation.layoutWidth, 390)
    assert.equal(mobilePresentation.layoutHeight, 844)
    assert.ok(desktopPresentation.displayScale < 1)
    assert.ok(desktopPresentation.displayScale * desktopPresentation.layoutWidth < 808)
  })

  void test('keeps the mobile page scrollbar visually thin after viewport downscaling', () => {
    assert.equal(resolveBrowserScrollbarLayoutThickness(3), 2)
    assert.equal(resolveBrowserScrollbarLayoutThickness(0.5), 8)
    assert.equal(resolveBrowserScrollbarLayoutThickness(0), 6)
  })

  void test('separates desktop and mobile presets, treating iPad as mobile', () => {
    const desktopPresets = listBrowserViewportResolutionPresets('desktop')
    const mobilePresets = listBrowserViewportResolutionPresets('mobile')

    assert.deepEqual(
      desktopPresets.map(({ id }) => id),
      ['desktop-fhd', 'macbook-14', 'laptop-1440', 'laptop-1366']
    )
    assert.deepEqual(
      mobilePresets.map(({ id }) => id),
      ['ipad-air', 'ipad-pro-11', 'iphone-pro-max', 'iphone-standard', 'pixel-7', 'galaxy-s20']
    )
    assert.ok(desktopPresets.every((preset) => preset.mode === 'desktop' && !preset.mobile))
    assert.ok(mobilePresets.every((preset) => preset.mode === 'mobile' && preset.mobile))
    assert.deepEqual(
      BrowserViewportResolutionPresets.map(({ width, height, mobile }) => [width, height, mobile]),
      [
        [1920, 1080, false],
        [1512, 982, false],
        [1440, 900, false],
        [1366, 768, false],
        [820, 1180, true],
        [834, 1194, true],
        [430, 932, true],
        [390, 844, true],
        [412, 915, true],
        [360, 800, true],
      ]
    )
  })

  void test('clamps custom dimensions without dropping the current device mode', () => {
    assert.deepEqual(
      normalizeBrowserViewportResolution({
        width: 120,
        height: 9999,
        mobile: true,
      }),
      {
        width: 320,
        height: 2160,
        mobile: true,
      }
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
      startViewport: { width: 1280, height: 720, mobile: false },
      startX: 100,
      startY: 100,
      viewport: { width: 1280, height: 720, mobile: false },
    }

    assert.deepEqual(resolveDraggedBrowserViewport(drag, 120, 110), {
      width: 1360,
      height: 760,
      mobile: false,
    })
    assert.deepEqual(
      resolveKeyboardResizedBrowserViewport(
        { width: 390, height: 844, mobile: true } as BrowserViewportWithDeviceMode,
        'ArrowRight',
        10
      ),
      { width: 400, height: 844, mobile: true }
    )
  })

  void test('replays viewport intent when dimensions or device emulation differ', () => {
    const desktopViewport = { width: 1440, height: 900, mobile: false }
    const mobileViewport = { width: 1440, height: 900, mobile: true }

    assert.deepEqual(resolveBrowserViewportIntentRestore(null, desktopViewport), desktopViewport)
    assert.equal(
      resolveBrowserViewportIntentRestore({ width: 1440, height: 900 }, desktopViewport),
      null
    )
    assert.deepEqual(
      resolveBrowserViewportIntentRestore(mobileViewport, desktopViewport),
      desktopViewport
    )
    assert.equal(resolveBrowserViewportIntentRestore(null, null), null)
  })

  void test('wires device mode through Desktop controls, surfaces, and IPC', () => {
    const modeButtonSource = readFileSync(
      new URL(
        '../../../../../../src/mods/browser/renderer/components/chat/browser/chrome/BrowserViewportModeButton.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const resolutionButtonSource = readFileSync(
      new URL(
        '../../../../../../src/mods/browser/renderer/components/chat/browser/chrome/BrowserViewportResolutionButton.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const controlledSurfaceSource = readFileSync(
      new URL(
        '../../../../../../src/mods/browser/renderer/runtime/browser/DesktopControlledBrowserSurfaceView.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const workspaceStageSource = readFileSync(
      new URL(
        '../../../../../../src/mods/browser/renderer/components/chat/browser/workspace/BrowserWorkspaceStage.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const workspaceStageStyles = readFileSync(
      new URL(
        '../../../../../../src/mods/browser/renderer/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css',
        import.meta.url
      ),
      'utf8'
    )
    const desktopBrowserServiceSource = readFileSync(
      new URL('../../../../../../src/mods/browser/main/DesktopBrowserService.ts', import.meta.url),
      'utf8'
    )

    assert.doesNotMatch(modeButtonSource, /ResizeObserver/u)
    assert.match(resolutionButtonSource, /listBrowserViewportResolutionPresets\(currentMode\)/u)
    assert.match(
      resolutionButtonSource,
      /controller\.setBrowserViewMode\(currentMode, normalized\)/u
    )
    assert.match(controlledSurfaceSource, /isSettingViewport=\{stage\.isSettingViewport\}/u)
    assert.match(controlledSurfaceSource, /browserViewMode=\{stage\.browserViewMode\}/u)
    assert.match(controlledSurfaceSource, /onViewportResize=\{stage\.setViewport\}/u)
    assert.doesNotMatch(workspaceStageSource, /data-browser-view-mode/u)
    assert.doesNotMatch(workspaceStageStyles, /data-browser-view-mode/u)
    assert.match(desktopBrowserServiceSource, /readBrowserViewportMobile\(request\)/u)
    assert.match(desktopBrowserServiceSource, /mobile === undefined \? \{\} : \{ mobile \}/u)
  })
})
