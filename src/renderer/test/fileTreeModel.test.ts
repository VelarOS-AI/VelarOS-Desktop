import '../../shared/extensions'

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { WorkbenchDirectoryEntry } from '@velaros/core/types'

import {
  buildTreeNodes,
  type FileTreeNodeData,
} from '@/features/workbench/models/files/fileTree.model'

function directory(path: string): WorkbenchDirectoryEntry {
  return {
    name: path === '.' ? 'project' : (path.split('/').at(-1) ?? path),
    path,
    type: 'directory',
    size: null,
    modifiedAt: null,
    hasChildren: true,
  }
}

function file(path: string): WorkbenchDirectoryEntry {
  return {
    name: path.split('/').at(-1) ?? path,
    path,
    type: 'file',
    size: 1,
    modifiedAt: 1,
    hasChildren: false,
  }
}

function countTreeNodes(nodes: readonly FileTreeNodeData[]): number {
  return nodes.reduce((count, node) => count + 1 + countTreeNodes(node.children ?? []), 0)
}

void describe('buildTreeNodes', () => {
  void test('keeps cached descendants out of the Arborist model while their directory is collapsed', () => {
    const cachedDependencyFiles = Array.from({ length: 5_000 }, (_, index) =>
      file(`node_modules/package-${index}.js`)
    )
    const childrenByPath = new Map<string, WorkbenchDirectoryEntry[]>([
      ['.', [directory('src'), directory('node_modules')]],
      ['src', [file('src/index.ts')]],
      ['node_modules', cachedDependencyFiles],
    ])

    const collapsedTree = buildTreeNodes([directory('.')], childrenByPath, new Set(['.']))
    assert.equal(countTreeNodes(collapsedTree), 3)
    assert.deepEqual(collapsedTree[0]?.children?.[1]?.children, [])

    const expandedTree = buildTreeNodes(
      [directory('.')],
      childrenByPath,
      new Set(['.', 'node_modules'])
    )
    assert.equal(countTreeNodes(expandedTree), 5_003)
  })
})
