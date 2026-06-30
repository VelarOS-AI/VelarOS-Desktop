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

test('memory graph drag interrupts pending zoom transitions and moves the node immediately', () => {
  assert.match(SimulationSource, /\.on\('start'[\s\S]*?svg\.interrupt\(\)/u)
  assert.match(SimulationSource, /\.on\('drag'[\s\S]*?d\.x = e\.x[\s\S]*?d\.y = e\.y/u)
  assert.match(
    SimulationSource,
    /\.on\('drag'[\s\S]*?setNodeTransform\(d\.id,\s*e\.x,\s*e\.y\)[\s\S]*?requestPositionLinksForNode\(d\.id\)/u
  )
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
