/**
 * @test-meta
 * title: 缩进参考线
 * summary: 渲染层 · 功能：验证缩进参考线的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { Text } from '@codemirror/state'
import { test } from 'bun:test'

import {
  buildWorkbenchIdeaIndentGuideColumns,
  buildWorkbenchIdeaIndentGuideDescriptors,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchIndentGuides'

function doc(lines: string[]): Text {
  return Text.of(lines)
}

function columnsFor(lines: string[]): Map<number, number[]> {
  return buildWorkbenchIdeaIndentGuideColumns(doc(lines), 2)
}

test('workbench indent guides follow IDEA descriptor ranges', () => {
  const columns = columnsFor([
    'return {',
    '  main: {',
    '    define,',
    '    build: {',
    '      externalizeDeps: {',
    '        exclude: [',
    "          '@velaros/core',",
    '        ],',
    '      },',
    '    },',
    '  },',
    '}',
  ])

  assert.equal(columns.has(2), false)
  assert.deepEqual(columns.get(3), [2])
  assert.deepEqual(columns.get(5), [2, 4])
  assert.deepEqual(columns.get(6), [2, 4, 6])
  assert.deepEqual(columns.get(7), [2, 4, 6, 8])
  assert.deepEqual(columns.get(8), [2, 4, 6])
  assert.equal(columns.has(11), false)
})

test('workbench indent guides treat comment-only lines like IDEA blank lines', () => {
  const columns = columnsFor([
    'function main() {',
    '  if (enabled) {',
    '    // comment-only line keeps the parent guide',
    '    run()',
    '  }',
    '}',
  ])

  assert.deepEqual(columns.get(3), [2])
  assert.deepEqual(columns.get(4), [2])
  assert.equal(columns.get(3)?.includes(4), false)
})

test('workbench indent guide descriptors keep IDEA zero-based exclusive ranges', () => {
  const descriptors = buildWorkbenchIdeaIndentGuideDescriptors(
    doc(['function main() {', '  if (enabled) {', '    run()', '  }', '}']),
    2
  )

  assert.deepEqual(
    descriptors.map((descriptor) => [
      descriptor.indentLevel,
      descriptor.startLine,
      descriptor.endLine,
    ]),
    [[2, 1, 3]]
  )
})
