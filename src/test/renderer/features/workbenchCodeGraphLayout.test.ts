/**
 * @test-meta
 * title: workbench code graph layout cache
 * summary: Renderer workbench code graph layout should preserve existing node coordinates when graph batches expand.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkbenchCodeGraphEdge, WorkbenchCodeGraphNode } from '@velaros/core/types'

import {
  buildWorkbenchCodeGraphSimNodes,
  type WorkbenchCodeGraphPosition,
} from '../../../renderer/src/features/workbench/models/codeGraph/workbenchCodeGraphLayout'

function node(id: string): WorkbenchCodeGraphNode {
  return {
    id,
    label: id,
    path: `${id}.ts`,
    language: 'typescript',
    kind: 'file',
  }
}

const edges: WorkbenchCodeGraphEdge[] = [{ from: 'file:a', to: 'file:b', kind: 'imports' }]

test('buildWorkbenchCodeGraphSimNodes restores cached positions for existing nodes', () => {
  const cached = new Map<string, WorkbenchCodeGraphPosition>([
    ['file:a', { x: 42, y: -12, vx: 1, vy: 2 }],
  ])

  const result = buildWorkbenchCodeGraphSimNodes({
    nodes: [node('file:a'), node('file:b')],
    edges,
    centerId: null,
    previousPositions: cached,
  })

  assert.equal(result.restoredCount, 1)
  assert.equal(result.nodes.get('file:a')?.x, 42)
  assert.equal(result.nodes.get('file:a')?.y, -12)
  assert.equal(result.nodes.get('file:a')?.degree, 1)
  assert.notEqual(result.nodes.get('file:b')?.x, 42)
})
