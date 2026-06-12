/**
 * @test-meta
 * title: workbench code graph staged loading
 * summary: Renderer workbench code graph should merge initial/full graph batches without reordering already visible nodes.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkbenchGetCodeGraphResult } from '@velaros/core/types'

import { mergeWorkbenchCodeGraphBatches } from '../../../renderer/src/features/workbench/models/codeGraph/workbenchCodeGraphLoading'

function graph(
  nodes: Array<{ id: string; label?: string }>,
  edges: Array<{ from: string; to: string; kind?: string }> = []
): WorkbenchGetCodeGraphResult {
  return {
    projectRoot: '/repo',
    mode: 'full',
    nodes: nodes.map((node) => ({
      id: node.id,
      label: node.label ?? node.id,
      path: `${node.id}.ts`,
      language: 'typescript',
      kind: 'file',
    })),
    edges: edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      kind: edge.kind ?? 'imports',
    })),
    truncated: false,
  }
}

test('mergeWorkbenchCodeGraphBatches keeps visible node order and appends full-only nodes', () => {
  const initial = graph(
    [
      { id: 'file:a', label: 'a-initial' },
      { id: 'file:b', label: 'b-initial' },
    ],
    [{ from: 'file:a', to: 'file:b' }]
  )
  const full = graph(
    [
      { id: 'file:b', label: 'b-full' },
      { id: 'file:c', label: 'c-full' },
      { id: 'file:a', label: 'a-full' },
    ],
    [
      { from: 'file:a', to: 'file:b' },
      { from: 'file:b', to: 'file:c' },
    ]
  )

  const merged = mergeWorkbenchCodeGraphBatches(initial, full)

  assert.deepEqual(
    merged.nodes.map((node) => `${node.id}:${node.label}`),
    ['file:a:a-full', 'file:b:b-full', 'file:c:c-full']
  )
  assert.deepEqual(merged.edges, [
    { from: 'file:a', to: 'file:b', kind: 'imports' },
    { from: 'file:b', to: 'file:c', kind: 'imports' },
  ])
})
