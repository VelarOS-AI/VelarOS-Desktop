import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  buildWorkbenchCodeGraphRepulsionPairs,
  MAX_REPULSION_NEIGHBORS_PER_NODE,
  type WorkbenchCodeGraphSimNode,
} from '../../src/renderer/src/features/workbench/models/codeGraph/workbenchCodeGraphLayout'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('code graph nodes do not open files on click', () => {
  const dialogSource = readRepoFile(
    'src/renderer/src/features/workbench/components/codeGraph/CodeGraphDialog.tsx'
  )
  const canvasSource = readRepoFile(
    'src/renderer/src/features/workbench/components/codeGraph/CodeGraphCanvas.tsx'
  )
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.doesNotMatch(dialogSource, /handleSelectNode/u)
  assert.doesNotMatch(dialogSource, /onSelectNode=/u)
  assert.doesNotMatch(canvasSource, /onSelectNode/u)
  assert.doesNotMatch(zhMessages, /点击节点打开文件/u)
  assert.doesNotMatch(enMessages, /click a node to open the file/u)
})

test('dense code graph simulation uses capped repulsion instead of all node pairs', () => {
  const layoutSource = readRepoFile(
    'src/renderer/src/features/workbench/models/codeGraph/workbenchCodeGraphLayout.ts'
  )
  const canvasSource = readRepoFile(
    'src/renderer/src/features/workbench/components/codeGraph/CodeGraphCanvas.tsx'
  )

  assert.match(layoutSource, /buildWorkbenchCodeGraphRepulsionPairs/u)
  assert.match(layoutSource, /MAX_REPULSION_NEIGHBORS_PER_NODE/u)
  assert.match(canvasSource, /buildWorkbenchCodeGraphRepulsionPairs/u)
  assert.doesNotMatch(canvasSource, /for \(let j = 0; j < count; j\+\+\)/u)
})

test('dense code graph repulsion pair builder caps neighbors per node', () => {
  const nodes: WorkbenchCodeGraphSimNode[] = Array.from({ length: 80 }, (_, index) => ({
    id: `node-${index}`,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    degree: index % 6,
  }))

  const pairs = buildWorkbenchCodeGraphRepulsionPairs(nodes, {
    cellSize: 1_000,
    maxNeighborsPerNode: MAX_REPULSION_NEIGHBORS_PER_NODE,
  })

  assert.ok(pairs.length <= nodes.length * MAX_REPULSION_NEIGHBORS_PER_NODE)
  assert.ok(pairs.length < (nodes.length * (nodes.length - 1)) / 2)
  assert.ok(pairs.every((pair) => pair.source.id !== pair.target.id))
})
