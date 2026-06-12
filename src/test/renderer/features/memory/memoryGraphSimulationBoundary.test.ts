/**
 * @test-meta
 * title: memory graph simulation performance boundary
 * summary: Renderer memory graph simulation should keep drag, hover and dense-mode performance guards wired.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const SimulationSource = readFileSync(
  'src/renderer/src/features/memory/graph/useMemoryGraphSimulation.ts',
  'utf8'
)
const StylesSource = readFileSync(
  'src/renderer/src/features/memory/graph/MemoryGraphStyles.tsx',
  'utf8'
)

test('memory graph batches drag link writes through animation frames', () => {
  assert.match(SimulationSource, /requestPositionLinksForNode/u)
  assert.match(SimulationSource, /flushPendingDragLinks/u)
  assert.doesNotMatch(SimulationSource, /\.on\('drag'[\s\S]*?positionLinksForNode\(d\.id\)/u)
})

test('memory graph delays hover clear to prevent flicker between adjacent nodes', () => {
  assert.match(SimulationSource, /scheduleHoverClear/u)
  assert.match(SimulationSource, /cancelHoverClear/u)
  assert.match(SimulationSource, /HOVER_CLEAR_DELAY_MS/u)
})

test('memory graph exposes dense mode styling for heavy SVG scenes', () => {
  assert.match(SimulationSource, /mg-dense/u)
  assert.match(StylesSource, /\.mg-svg\.mg-dense/u)
  assert.match(StylesSource, /animation:none!important/u)
})
