/**
 * @test-meta
 * title: Workbench 视口布局
 * summary: 验证桌面最小尺寸与窗口缩小时的侧栏/底栏 clamp。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getWorkbenchViewportProfile,
  resolveWorkbenchLayoutSizesForViewport,
  WORKBENCH_DESKTOP_VIEWPORT,
} from '@velaros/core/constants/workbenchViewport'

const DEFAULT_WORKBENCH_LAYOUT_SIZES = {
  commandPanelHeight: 210,
  filePaneWidth: 260,
  rightPaneWidth: 420,
} as const

test('workbench desktop viewport exposes minimum window size', () => {
  assert.equal(WORKBENCH_DESKTOP_VIEWPORT.minWidth, 1040)
  assert.equal(WORKBENCH_DESKTOP_VIEWPORT.minHeight, 680)
})

test('getWorkbenchViewportProfile maps width breakpoints', () => {
  assert.equal(getWorkbenchViewportProfile(1040), 'narrow')
  assert.equal(getWorkbenchViewportProfile(1200), 'compact')
  assert.equal(getWorkbenchViewportProfile(1400), 'standard')
  assert.equal(getWorkbenchViewportProfile(1680), 'wide')
})

test('resolveWorkbenchLayoutSizesForViewport keeps editor lane on minimum desktop width', () => {
  const resolved = resolveWorkbenchLayoutSizesForViewport(
    {
      width: WORKBENCH_DESKTOP_VIEWPORT.minWidth,
      height: WORKBENCH_DESKTOP_VIEWPORT.minHeight,
    },
    DEFAULT_WORKBENCH_LAYOUT_SIZES,
    { commandPanelOpen: true, rightToolOpen: true }
  )

  const editorWidth =
    WORKBENCH_DESKTOP_VIEWPORT.minWidth -
    resolved.filePaneWidth -
    resolved.rightPaneWidth -
    WORKBENCH_DESKTOP_VIEWPORT.rightToolRailWidth

  assert.ok(editorWidth >= WORKBENCH_DESKTOP_VIEWPORT.minEditorWidth)
  assert.ok(resolved.commandPanelHeight <= DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight)
})

test('resolveWorkbenchLayoutSizesForViewport preserves saved sizes on wide screens', () => {
  const resolved = resolveWorkbenchLayoutSizesForViewport(
    { width: 1680, height: 980 },
    DEFAULT_WORKBENCH_LAYOUT_SIZES,
    { commandPanelOpen: true, rightToolOpen: true }
  )

  assert.deepEqual(resolved, DEFAULT_WORKBENCH_LAYOUT_SIZES)
})
