/**
 * @test-meta
 * title: memory graph simulation model
 * summary: Renderer memory graph layout helpers should preserve positions and enable dense mode for heavy SVG scenes.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  type MemoryGraphPosition,
  resolveMemoryGraphDensityMode,
  restoreMemoryGraphNodePositions,
} from '../../../../renderer/src/features/memory/graph/memoryGraphSimulationModel'
import type { GraphNode } from '../../../../renderer/src/features/memory/graph/types'

function node(id: string): GraphNode {
  return {
    id,
    name: id,
    cat: 'preference',
    recall: 1,
    degree: 0,
    importance: 1,
    birth: 0,
    sub: 'preference',
    topApp: 'test',
    alive: true,
    shown: true,
    labelShown: false,
    curRecall: 1,
  }
}

test('restoreMemoryGraphNodePositions keeps cached coordinates across graph rebuilds', () => {
  const nodes = [node('memory:a'), node('memory:b')]
  const previous = new Map<string, MemoryGraphPosition>([
    ['memory:a', { x: 120, y: 88, vx: 2, vy: -1 }],
  ])

  const restored = restoreMemoryGraphNodePositions({
    nodes,
    centerOf: () => ({ x: 320, y: 240 }),
    previousPositions: previous,
    random: () => 0.5,
  })

  assert.equal(restored, 1)
  assert.equal(nodes[0].x, 120)
  assert.equal(nodes[0].y, 88)
  assert.equal(nodes[0].vx, 2)
  assert.equal(nodes[0].vy, -1)
  assert.equal(nodes[1].x, 320)
  assert.equal(nodes[1].y, 240)
})

test('resolveMemoryGraphDensityMode enables dense mode by primitive budget', () => {
  assert.equal(
    resolveMemoryGraphDensityMode({
      nodeCount: 80,
      edgeCount: 48,
      categoryCount: 6,
    }),
    true
  )
  assert.equal(
    resolveMemoryGraphDensityMode({
      nodeCount: 16,
      edgeCount: 12,
      categoryCount: 3,
    }),
    false
  )
})
