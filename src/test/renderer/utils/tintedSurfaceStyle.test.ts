/**
 * @test-meta
 * title: tinted surface 前景对比度推导
 * summary: 渲染层 · 标签/chip 在既有背景上推导可读文字色（AirJelly 文字分支，不改背景）。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  contrastRatio,
  getTintedSurfaceForeground,
  parseHexColor,
} from '@/utils/style/tintedSurfaceStyle'
import {
  resolveComposerChipTintedPreset,
  resolveMemoryPillTintedPreset,
  TintedSurfaceAccentHex,
  TintedSurfaceBackgroundHex,
} from '@/utils/style/tintedSurfacePresets'

test('parseHexColor accepts #rgb and #rrggbb', () => {
  assert.deepEqual(parseHexColor('#abc'), { r: 170, g: 187, b: 204 })
  assert.deepEqual(parseHexColor('#3b82f6'), { r: 59, g: 130, b: 246 })
  assert.equal(parseHexColor('not-a-color'), null)
})

test('getTintedSurfaceForeground returns WCAG-friendly contrast against existing soft bg', () => {
  const style = getTintedSurfaceForeground(
    TintedSurfaceAccentHex.violet,
    TintedSurfaceBackgroundHex.violetSoft,
    false
  )
  const background = parseHexColor(TintedSurfaceBackgroundHex.violetSoft)
  const foreground = parseHexColor(style['--tinted-surface-fg'])

  assert.ok(background)
  assert.ok(foreground)
  assert.ok(contrastRatio(background, foreground) >= 4.5)
  assert.equal(Object.keys(style).length, 1)
  assert.ok(!('--tinted-surface-bg' in style))
})

test('composer chip and memory pill presets share accent and background registry', () => {
  assert.deepEqual(resolveComposerChipTintedPreset({ chipDataPluginId: 'office-spreadsheet' }), {
    accent: TintedSurfaceAccentHex.green,
    background: TintedSurfaceBackgroundHex.greenSoft,
  })
  assert.deepEqual(resolveMemoryPillTintedPreset('kind-project'), {
    accent: TintedSurfaceAccentHex.teal,
    background: TintedSurfaceBackgroundHex.tealSoft,
  })
})

test('experimental composer chips use red accent on red soft background', () => {
  assert.deepEqual(
    resolveComposerChipTintedPreset({ chipDataPluginId: 'orchestrator', tone: 'experimental' }),
    { accent: TintedSurfaceAccentHex.red, background: TintedSurfaceBackgroundHex.redSoft }
  )
})
