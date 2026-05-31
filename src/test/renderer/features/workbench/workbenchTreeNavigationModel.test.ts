/**
 * @test-meta
 * title: 树导航模型
 * summary: 渲染层 · 功能：验证树导航模型的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildWorkbenchVisibleTreeNodes,
  getWorkbenchTreeKeyboardAction,
} from '../../../../renderer/src/features/workbench/models/files/workbenchTreeNavigationModel'
import type { WorkbenchDirectoryEntry } from '../../../../shared/types'

function entry(
  path: string,
  type: WorkbenchDirectoryEntry['type'] = 'file'
): WorkbenchDirectoryEntry {
  return {
    name: path.split('/').at(-1) ?? path,
    path,
    type,
    size: null,
    modifiedAt: null,
    hasChildren: type === 'directory',
  }
}

const rootEntries = [entry('src', 'directory'), entry('README.md')]
const childrenByPath = new Map<string, WorkbenchDirectoryEntry[]>([
  ['.', rootEntries],
  ['src', [entry('src/main.ts'), entry('src/ui', 'directory')]],
  ['src/ui', [entry('src/ui/App.tsx')]],
])

test('workbench tree navigation model flattens expanded visible nodes', () => {
  const nodes = buildWorkbenchVisibleTreeNodes({
    childrenByPath,
    expandedPaths: new Set(['.', 'src', 'src/ui']),
    rootEntries,
  })

  assert.deepEqual(
    nodes.map((node) => [node.depth, node.entry.path]),
    [
      [0, 'src'],
      [1, 'src/main.ts'],
      [1, 'src/ui'],
      [2, 'src/ui/App.tsx'],
      [0, 'README.md'],
    ]
  )
})

test('workbench tree navigation model moves selection with arrows', () => {
  const visibleNodes = buildWorkbenchVisibleTreeNodes({
    childrenByPath,
    expandedPaths: new Set(['.', 'src']),
    rootEntries,
  })

  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'ArrowDown',
      selectedPath: 'src',
      visibleNodes,
    }),
    { kind: 'select', path: 'src/main.ts' }
  )
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'End',
      selectedPath: 'src',
      visibleNodes,
    }),
    { kind: 'select', path: 'README.md' }
  )
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'ArrowDown',
      selectedPath: null,
      visibleNodes,
    }),
    { kind: 'select', path: 'src' }
  )
})

test('workbench tree navigation model expands, collapses, and opens selected nodes', () => {
  const collapsedNodes = buildWorkbenchVisibleTreeNodes({
    childrenByPath,
    expandedPaths: new Set(['.']),
    rootEntries,
  })
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.']),
      key: 'ArrowRight',
      selectedPath: 'src',
      visibleNodes: collapsedNodes,
    }),
    { kind: 'toggle-directory', path: 'src' }
  )

  const expandedNodes = buildWorkbenchVisibleTreeNodes({
    childrenByPath,
    expandedPaths: new Set(['.', 'src']),
    rootEntries,
  })
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'ArrowLeft',
      selectedPath: 'src',
      visibleNodes: expandedNodes,
    }),
    { kind: 'toggle-directory', path: 'src' }
  )
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'ArrowLeft',
      selectedPath: 'src/main.ts',
      visibleNodes: expandedNodes,
    }),
    { kind: 'select', path: 'src' }
  )
  assert.deepEqual(
    getWorkbenchTreeKeyboardAction({
      expandedPaths: new Set(['.', 'src']),
      key: 'Enter',
      selectedPath: 'src/main.ts',
      visibleNodes: expandedNodes,
    }),
    { kind: 'open-file', path: 'src/main.ts' }
  )
})
